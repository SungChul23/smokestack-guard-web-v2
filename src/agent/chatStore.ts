// 에이전트 대화 상태. 창을 닫아도(컴포넌트가 사라져도) 대화가 남도록 창 밖에 둔다.
// - 창 닫기 ≠ 초기화: 닫았다 다시 열면 이전 대화가 그대로 보인다. 초기화는 "새 대화" 버튼(reset)만 한다.
// - 이 브라우저 탭의 메모리에만 있다(새로고침하면 사라짐). 서버에는 conversation_id로 이어진다.
// - 답을 기다리는 중에 창을 닫아도 응답은 여기로 들어와 다시 열면 보인다.
// - 서버 주소(CARD_URL)가 없으면(로컬 개발·미리보기) 서버를 부르지 않고, 카드는 만든 요청 계획만 보여 준다.
// - 서버 길은 둘이다: 카드 /agent/card(DB 카드는 모델 호출 없음), 자유 입력 /agent/ask(모델이 도구를 고른다).
import { create } from "zustand";
import { API_BASE } from "../auth";
import { isPreviewMode } from "../preview/mode"; // PREVIEW-ONLY
import { CATALOG_VERSION, type Engine } from "./cards/catalog";
import type { QueryPlan, Value } from "./cards/plan";
import type { ToolResultView } from "./cards/ToolTable";

export const AGENT_URL = (import.meta.env.VITE_AGENT_URL as string | undefined) || "";
/** 에이전트 서버(/agent/ask, /agent/card). 따로 두지 않으면 AGENT_URL, 운영 빌드는 API와 같은 호스트(API_BASE, ALB가 /agent/를 에이전트로 보낸다), 로컬 개발·미리보기(Cognito 값 없음)는 비워 둔다(서버를 부르지 않음). */
export const CARD_URL = (import.meta.env.VITE_CARD_URL as string | undefined) || AGENT_URL || (import.meta.env.PROD && !isPreviewMode() ? API_BASE : "");

let agentToken: string | undefined;
/** 로그인 토큰(운영). 서버는 회원만 받는다. 로컬 개발 서버(AUTH_DISABLED)는 무시한다. */
export function setAgentToken(token: string | undefined) { agentToken = token; }
const headers = (): Record<string, string> => ({ "Content-Type": "application/json", ...(agentToken ? { Authorization: `Bearer ${agentToken}` } : {}) });
/** 에이전트 서버 요청 머리(내려받기에서도 쓴다) */
export const agentHeaders = headers;

/** 답을 내기까지 통과한 단계(서버가 적어 준다). kind: regex 정규식 · bedrock 모델 · code 코드 · db DB · card 카드 */
export interface Step { kind: string; stage: string; detail: string }
export interface Msg {
  id: number;
  who: "user" | "agent";
  text: string;
  live?: boolean;
  path?: Step[];
  /** 이 답을 만든 엔진(카드): law_search면 AI가 요약한 답이다 */
  engine?: Engine;
  /** 카드 폼으로 만든 요청 계획(도구가 연결되면 이것을 실행한다) */
  plan?: QueryPlan;
  /** 카드 요청을 도구가 실행한 결과(표) */
  result?: ToolResultView;
  /** '자세히 보기'로 접는 문장(운영 요약 리포트: 섹션 전체). 있으면 표도 함께 접는다 */
  details?: string[];
  /** 이름이 모호할 때 후보 중 하나를 고르게 하는 선택지(고르면 같은 계획에 target을 넣어 다시 보낸다) */
  pick?: { plan: QueryPlan; message: string; options: { id: string; label: string }[] };
  /** 같은 답에서 도구를 더 불렀을 때의 나머지 결과 표 */
  extra?: ToolResultView[];
  /** 에이전트가 폼으로 받겠다고 한 것(카드와 미리 채운 칸). 폼은 자동으로 열리고, 다시 열 수도 있다 */
  form?: { card: string; args: Record<string, Value>; missing: string[] };
}
/** 화면이 아는 선택(지도에서 고른 사업장·굴뚝). 자유 입력은 이것을 서버에 보내지 않는다(대상은 말한 이름·직전 대화·즐겨찾기로만 정한다). */
export interface ChatContext { stackId: string | null; siteId: string | null }

interface ChatState { messages: Msg[]; pending: boolean; conversationId?: string; formRequest?: { card: string; args: Record<string, Value>; nonce: number } }
export const useChat = create<ChatState>(() => ({ messages: [], pending: false, conversationId: undefined, formRequest: undefined }));

let formNonce = 0;
/** 카드 폼을 (미리 채워서) 연다. CardLauncher가 이 요청을 보고 연다. */
export function openForm(card: string, args: Record<string, Value> = {}) {
  useChat.setState({ formRequest: { card, args, nonce: ++formNonce } });
}

let nextId = 0;
let timers: number[] = [];
let epoch = 0; // 새 대화로 초기화하면 올라간다. 초기화 전에 보낸 요청의 늦은 응답은 버린다.
let lastAskTarget: string | null | undefined; // 직전 자유 입력 때의 화면 선택(undefined = 이번 대화에서 아직 묻지 않음)

const addMsg = (m: Omit<Msg, "id">) => useChat.setState((s) => ({ messages: [...s.messages, { id: ++nextId, ...m }] }));

/** "새 대화": 대화 내용과 서버 대화 번호를 비운다. */
export function resetChat() {
  epoch += 1;
  for (const t of timers) window.clearTimeout(t);
  timers = [];
  nextId = 0;
  lastAskTarget = undefined;
  useChat.setState({ messages: [], pending: false, conversationId: undefined, formRequest: undefined });
}

const busy = () => !!CARD_URL && useChat.getState().pending;

/** 질문 보내기. 답이 오기 전에는 다음 질문을 받지 않는다. */
export function sendMessage(text: string, ctx: ChatContext = { stackId: null, siteId: null }) {
  if (busy()) return;
  addMsg({ who: "user", text });
  if (CARD_URL) { askServer(text, ctx); return; }
  // 모델이 없으므로 답변을 만들지 않고, 연결 전이라는 안내만 보여 준다.
  const mine = epoch;
  timers.push(window.setTimeout(() => {
    if (mine === epoch) addMsg({ who: "agent", text: "에이전트가 아직 연결되지 않았습니다." });
  }, 350));
}

interface AskReply {
  status: string;
  text: string;
  results?: ToolResultView[];
  plan?: { card: string; args: Record<string, Value> } | null;
  pick?: { plan: { card: string; args: Record<string, Value> }; message: string; options: { id: string; label: string }[] } | null;
  form?: { card: string; args: Record<string, Value>; missing: string[]; message: string } | null;
  trace?: { steps?: Step[] };
}

/** 서버가 직전 대화를 이어서 읽도록 보내는 요약: 마지막 3번의 (질문 · 부른 도구와 칸 · 답 앞부분). 카드로 물은 것도 포함한다. */
/** 결과 표의 앞 5행을 한 줄로 줄인다("1위가 누구였지" 같은 후속 질문이 풀리도록. 문장에는 머리글만 있고 행은 표로 따로 보여서 서버가 모른다). */
export function rowsPreview(r: ToolResultView | undefined, n = 5): string {
  if (!r || !r.rows?.length) return "";
  const cols = r.columns.slice(0, 5);
  const body = r.rows.slice(0, n).map((row) => cols.map((c) => row[c.key]).filter((v) => v !== null && v !== undefined && v !== "").join(" | "));
  return `표(${cols.map((c) => c.label).join(" | ")}): ${body.join(" ; ")}`;
}

export function historyOf(messages: Msg[]) {
  const out: { q: string; tool: string; args: Record<string, Value>; result: string }[] = [];
  messages.forEach((m, i) => {
    const prev = messages[i - 1];
    if (m.who === "agent" && m.plan && prev?.who === "user") {
      const rows = rowsPreview(m.result);
      out.push({ q: prev.text, tool: m.plan.card, args: m.plan.args, result: (m.text.slice(0, 300) + (rows ? ` ${rows}` : "")).slice(0, 700) });
    }
  });
  return out.slice(-3);
}

/** 자유 입력: 서버(/agent/ask)가 가드 → 모델이 도구 선택 → 코드 검사 → 도구 실행 → 출력을 하고, 지나온 단계를 trace로 돌려준다. */
function askServer(text: string, ctx: ChatContext) {
  const mine = epoch;
  useChat.setState({ pending: true });
  const reply = (m: Omit<Msg, "id" | "who">) => {
    if (mine !== epoch) return;
    useChat.setState({ pending: false });
    addMsg({ who: "agent", live: true, ...m });
  };
  const history = historyOf(useChat.getState().messages.slice(0, -1)); // 방금 한 질문은 뺀다
  // 화면에서 고른 대상: 질문에 이름이 없을 때의 기본 대상(우선순위는 서버 prompt.py 규칙 3). 직전 질문 뒤에 바뀌었으면 알린다.
  const target = ctx.stackId ?? ctx.siteId ?? null;
  const changed = lastAskTarget !== undefined && history.length > 0 && target !== lastAskTarget;
  lastAskTarget = target;
  const context = target ? { selectedTarget: target, selectionChanged: changed } : {};
  fetch(`${CARD_URL}/agent/ask`, {
    method: "POST",
    headers: headers(),
    body: JSON.stringify({ message: text, context, history }),
  })
    .then(async (r) => (r.ok ? r.json() : Promise.reject(new Error((await r.json().catch(() => null))?.detail ?? String(r.status)))))
    .then((r: AskReply) => {
      const results = r.results ?? [];
      reply({
        text: r.text,
        result: results[0],
        extra: results.slice(1),
        plan: (r.plan as unknown as QueryPlan) ?? undefined,
        pick: (r.pick as unknown as Msg["pick"]) ?? undefined,
        form: r.form ? { card: r.form.card, args: r.form.args, missing: r.form.missing } : undefined,
        path: r.trace?.steps ?? [],
      });
      if (r.form && mine === epoch) openForm(r.form.card, r.form.args);
    })
    .catch((e: Error) => reply({ text: `에이전트 호출 실패: ${e.message}` }));
}

/** 카드 폼(또는 바로 보기)을 보냈을 때. 서버가 연결돼 있으면 도구를 실행하고, 아니면 만든 요청 계획만 보여 준다. */
export function postPlan(summary: string, plan: QueryPlan) {
  if (busy()) return;
  addMsg({ who: "user", text: summary });
  runPlan(plan);
}

function runPlan(plan: QueryPlan) {
  if (!CARD_URL) {
    addMsg({ who: "agent", text: "서버가 연결되지 않아 실행하지 않고, 만든 요청 계획만 보여 드립니다.", plan });
    return;
  }
  const mine = epoch;
  useChat.setState({ pending: true });
  const reply = (m: Omit<Msg, "id" | "who">) => {
    if (mine !== epoch) return;
    useChat.setState({ pending: false });
    addMsg({ who: "agent", live: true, ...m });
  };
  fetch(`${CARD_URL}/agent/card`, { method: "POST", headers: headers(), body: JSON.stringify({ plan }) })
    .then(async (r) => (r.ok ? r.json() : Promise.reject(new Error((await r.json().catch(() => null))?.detail ?? String(r.status)))))
    .then((r: { result: ToolResultView; text: string; details?: string[]; engine?: Engine; catalog_version?: string }) => {
      const res = r.result;
      if (res.status === "needs_input" && res.needs) {
        reply({ text: res.needs.message, pick: { plan, message: res.needs.message, options: res.needs.options } });
        return;
      }
      const stale = r.catalog_version && r.catalog_version !== CATALOG_VERSION && res.status !== "ok"
        ? "\n\n화면의 카드 목록이 서버와 다릅니다. 새로고침하면 맞춰집니다." : "";
      reply({ text: r.text + stale, result: res, plan, engine: r.engine, details: r.details?.length ? r.details : undefined });
    })
    .catch((e: Error) => reply({ text: `카드 실행 실패: ${e.message}` }));
}

/** 후보 중 하나를 골랐을 때: 같은 계획에 target을 넣어 다시 보낸다. */
export function pickTarget(pick: NonNullable<Msg["pick"]>, opt: { id: string; label: string }) {
  if (busy()) return;
  useChat.setState((s) => ({ messages: s.messages.map((x) => (x.pick === pick ? { ...x, pick: undefined } : x)) }));
  addMsg({ who: "user", text: opt.label });
  runPlan({ ...pick.plan, args: { ...pick.plan.args, target: opt.id } });
}
