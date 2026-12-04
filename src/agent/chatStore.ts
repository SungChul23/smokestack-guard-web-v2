// 에이전트 대화 상태. 창을 닫아도(컴포넌트가 사라져도) 대화가 남도록 창 밖에 둔다.
// - 창 닫기 ≠ 초기화: 닫았다 다시 열면 이전 대화가 그대로 보인다. 초기화는 "새 대화" 버튼(reset)만 한다.
// - 탭 보관소(sessionStorage)에 대화 id와 말풍선을 둬서 같은 탭 새로고침에 이어진다(탭을 닫으면 사라짐, spec 323).
//   서버(운영 로그인)는 conversation_id로 대화 기록을 이어 가고, 직전 대화는 서버 기록으로 만든다.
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
/** 로그인 토큰(운영). 서버는 회원만 받는다. 로컬 개발 서버(AUTH_DISABLED)는 무시한다.
 *  토큰의 사용자(sub)로 탭 보관소를 맞춘다: 같은 사용자면 되살리고, 다르면 지운다(공용 PC에서 남의 대화를 잇지 않게). */
export function setAgentToken(token: string | undefined) {
  agentToken = token;
  bindChatUser(subOf(token));
}
/** 액세스 토큰(JWT)의 sub. JWT가 아니면(로컬 개발 토큰) null. 서명은 서버가 확인한다(여기서는 보관소 주인을 가리는 데만 쓴다). */
export function subOf(token: string | undefined): string | null {
  const part = token?.split(".")[1];
  if (!part) return null;
  try {
    const json = JSON.parse(atob(part.replace(/-/g, "+").replace(/_/g, "/")));
    return typeof json.sub === "string" ? json.sub : null;
  } catch {
    return null;
  }
}
const headers = (): Record<string, string> => ({ "Content-Type": "application/json", ...(agentToken ? { Authorization: `Bearer ${agentToken}` } : {}) });
/** 에이전트 서버 요청 머리(내려받기에서도 쓴다) */
export const agentHeaders = headers;

/** 꼬리물기 카드: 서버가 결과를 보고 고른 다음 계획(검사를 통과한 것) */
export interface NextCard { title: string; reason: string; plan: { card: string; args: Record<string, Value>; version?: string }; key?: string }
/** 카드를 어디서 눌렀나(서버 활동 기록용) */
export type CardSource = "starter" | "next" | "drawer" | "help" | "model" | "preset" | "pick";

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
  /** 꼬리물기: 서버가 이 결과로 고른 다음 카드 1장(답 아래 '다음으로 볼 것') */
  next?: NextCard;
  /** 이름이 모호할 때 후보 중 하나를 고르게 하는 선택지(고르면 같은 계획에 target을 넣어 다시 보낸다) */
  /** slot: 고른 값을 넣을 칸(기본 target, 비교 카드의 두 번째 대상은 target_b) */
  pick?: { plan: QueryPlan; message: string; options: { id: string; label: string }[]; slot?: string };
  /** 같은 답에서 도구를 더 불렀을 때의 나머지 결과 표 */
  extra?: ToolResultView[];
  /** 에이전트가 폼으로 받겠다고 한 것(카드와 미리 채운 칸). 답 말풍선 안에 빈 칸만 받는 폼으로 보인다(InlineForm) */
  form?: { card: string; args: Record<string, Value>; missing: string[] };
  /** 탭 보관소에서 되살린 말풍선(글을 다시 흘리지 않는다) */
  restored?: boolean;
  /** 자유 입력 답 맨 위의 연결 요약(spec 321 FR-11). by=model이면 AI가 결과만 보고 쓴 글, template이면 코드 틀 */
  lead?: { by: string; text: string };
  /** AI(모델) 응답이 원활하지 않았다: 답 아래에 '카드로 묻기'를 보여 준다(카드는 AI 없이 조회) */
  offerCards?: boolean;
  /** 불러온 대화의 '표 다시 보기': 서버가 저장한 실행 계획을 번호(seq·i)로 다시 조회한다(화면은 계획을 갖지 않는다) */
  replay?: { seq: number; items: { i: number; title: string }[]; state: "idle" | "loading" | "done" | "error"; notes?: string[] };
}

interface StoredMessage {
  seq: number;
  who: "user" | "agent";
  text: string;
  replays?: { i: number; title: string }[];
  law?: { title: string; rows: { n: number; source: string; excerpt: string }[]; notices: string[] }[];
}

/** 저장해 둔 법령 근거(번호·출처·원문 앞부분)를 표로. 모델·검색을 다시 부르지 않는다 */
function lawView(l: NonNullable<StoredMessage["law"]>[number]): ToolResultView {
  return {
    tool: "search_law", status: "ok", title: `${l.title} · 근거`, summary: {}, meta: {}, notices: l.notices,
    columns: [{ key: "n", label: "번호" }, { key: "source", label: "근거" }, { key: "excerpt", label: "원문(앞부분)" }],
    rows: l.rows,
  };
}

/** 저장된 말풍선 → 화면 말풍선. 법령 답은 근거 표를 바로 붙이고, 조회 답은 '표 다시 보기'를 단다 */
export function restoreMessage(m: StoredMessage, id: number): Msg {
  const out: Msg = { id, who: m.who, text: m.text, live: true, restored: true };
  const law = (m.law ?? []).map(lawView);
  if (law.length) { out.result = law[0]; if (law.length > 1) out.extra = law.slice(1); }
  if (m.who === "agent" && m.replays?.length) out.replay = { seq: m.seq, items: m.replays, state: "idle" };
  return out;
}
/** 법령 답을 AI가 요약했나: 카드(engine=law_search) 또는 자유 입력에서 search_law 결과의 요약을 모델이 쓴 경우. 고정 답(원문 정리)은 아니다 */
export function lawByAi(m: Msg): boolean {
  // 카드(law_search)도 실제로 모델이 쓴 요약일 때만: 조문·용어 카드는 원문을 그대로 보여 주므로(2026-12-03) AI 표시를 붙이지 않는다
  const byModel = (r: ToolResultView | undefined) => !!r && r.status === "ok" && !!(r.summary as { model?: unknown } | undefined)?.model;
  if (m.engine === "law_search") return byModel(m.result);
  return [m.result, ...(m.extra ?? [])].some((r) => r?.tool === "search_law" && byModel(r));
}

/** 화면이 아는 선택(지도에서 고른 사업장·굴뚝). 자유 입력은 이것을 서버에 보내지 않는다(대상은 말한 이름·직전 대화·즐겨찾기로만 정한다). */
export interface ChatContext { stackId: string | null; siteId: string | null }

interface ChatState { messages: Msg[]; pending: boolean; conversationId?: string; formRequest?: { card: string; args: Record<string, Value>; nonce: number }; cardsOpen: boolean }
export const useChat = create<ChatState>(() => ({ messages: [], pending: false, conversationId: undefined, formRequest: undefined, cardsOpen: false }));

/** 입력칸 위 카드 영역(대분류 → 카드 → 폼)을 펼치거나 접는다. 기본은 접힘: 처음 화면의 예시와 말풍선 폼으로 충분할 때가 많다. */
export function showCards(open: boolean) {
  useChat.setState({ cardsOpen: open });
}

let formNonce = 0;
/** 카드 폼을 (미리 채워서) 연다. CardLauncher가 이 요청을 보고 연다. */
export function openForm(card: string, args: Record<string, Value> = {}) {
  useChat.setState({ formRequest: { card, args, nonce: ++formNonce }, cardsOpen: true });
}

let nextId = 0;
let timers: number[] = [];
let epoch = 0; // 새 대화로 초기화하면 올라간다. 초기화 전에 보낸 요청의 늦은 응답은 버린다.

const addMsg = (m: Omit<Msg, "id">) => useChat.setState((s) => ({ messages: [...s.messages, { id: ++nextId, ...m }] }));

// ── 탭 보관소(spec 323) ───────────────────────────────────────
export const SESSION_KEY = "moki.chat.v1";
const SESSION_MAX = 40;
let boundSub: string | null | undefined; // 아직 사용자를 모르면 undefined(보관하지 않는다)

/** 큰 칸(그래프 시계열)을 빼고 보관할 모양으로 */
function slim(m: Msg): Msg {
  const strip = (r: ToolResultView | undefined) => {
    if (!r?.summary) return r;
    const rest = { ...(r.summary as Record<string, unknown>) };
    delete rest.series;
    const chart = rest.chart;
    if (chart && typeof chart === "object") rest.chart = { ...(chart as Record<string, unknown>), stacks: undefined };
    return { ...r, summary: rest } as ToolResultView;
  };
  return { ...m, result: strip(m.result), extra: m.extra?.map((x) => strip(x) as ToolResultView) };
}

function saveSession() {
  if (boundSub === undefined) return;
  try {
    const s = useChat.getState();
    if (!s.messages.length && !s.conversationId) {
      sessionStorage.removeItem(SESSION_KEY);
      return;
    }
    sessionStorage.setItem(SESSION_KEY, JSON.stringify({ sub: boundSub, conversationId: s.conversationId, messages: s.messages.slice(-SESSION_MAX).map(slim) }));
  } catch {
    // 보관이 안 되는 환경(용량·사생활 모드)이어도 대화는 계속한다
  }
}

/** 탭 보관소를 지운다(로그아웃 때). */
export function clearChatSession() {
  try {
    sessionStorage.removeItem(SESSION_KEY);
  } catch {
    /* 무시 */
  }
}

/** 로그인 사용자를 알린다. 같은 사용자의 보관이 있으면 되살리고, 다른 사용자 것이면 지운다. */
export function bindChatUser(sub: string | null) {
  if (boundSub === sub) return;
  boundSub = sub;
  let saved: { sub?: string | null; conversationId?: string; messages?: Msg[] } | null = null;
  try {
    saved = JSON.parse(sessionStorage.getItem(SESSION_KEY) ?? "null");
  } catch {
    saved = null;
  }
  if (!saved || saved.sub !== sub) {
    clearChatSession();
    if (useChat.getState().messages.length) resetChat();
    return;
  }
  if (useChat.getState().messages.length) return; // 이미 이 탭에서 대화 중이면 그대로
  const messages = (saved.messages ?? []).map((m) => ({ ...m, restored: true }));
  nextId = messages.reduce((a, m) => Math.max(a, m.id), 0);
  useChat.setState({ messages, conversationId: saved.conversationId });
}

useChat.subscribe((s, prev) => {
  if (s.messages !== prev.messages || s.conversationId !== prev.conversationId) saveSession();
});

/** "새 대화": 대화 내용과 서버 대화 번호를 비운다(탭 보관소도). 이전 대화는 서버에 보존 기간 동안 남는다. */
export function resetChat() {
  epoch += 1;
  for (const t of timers) window.clearTimeout(t);
  timers = [];
  nextId = 0;
  seen = [];
  useChat.setState({ messages: [], pending: false, conversationId: undefined, formRequest: undefined, cardsOpen: false });
  clearChatSession();
}

/** 내 최근 대화(spec 323 후속): 서버에 저장된 본인 대화 목록. 운영 로그인만(로컬은 enabled=false). */
export interface RecentConversation { conversation_id: string; title: string; started_at: string; last_at: string; turns: number }

export async function listConversations(): Promise<{ enabled: boolean; items: RecentConversation[] }> {
  if (!CARD_URL) return { enabled: false, items: [] };
  const r = await fetch(`${CARD_URL}/agent/conversations`, { headers: headers() });
  if (!r.ok) throw new Error(String(r.status));
  return r.json();
}

/** 저장된 대화를 불러와 이어 간다: 말풍선(가린 질문·답 문장)을 되살리고 대화 id를 바꾼다. 표·그래프는 저장하지 않아 다시 물어야 보인다. */
export async function loadConversation(conversationId: string): Promise<boolean> {
  if (!CARD_URL || busy()) return false;
  const r = await fetch(`${CARD_URL}/agent/conversations/${encodeURIComponent(conversationId)}`, { headers: headers() });
  if (!r.ok) return false;
  const body = (await r.json()) as { conversation_id: string; messages: StoredMessage[] };
  resetChat();
  const messages: Msg[] = body.messages.map((m, i) => restoreMessage(m, i + 1));
  messages.push({ id: messages.length + 1, who: "agent", live: true, restored: true, text: "이전 대화를 불러왔습니다. 표는 답 아래 '표 다시 보기'로 그때 기준으로 다시 볼 수 있습니다. 새 질문은 굴뚝·사업장 이름을 넣어 물어 주십시오(다시 연 표는 '2위'처럼 가리켜도 됩니다)." });
  nextId = messages.length;
  useChat.setState({ messages, conversationId: body.conversation_id });
  // 이어 가기 시작(결정 A): 서버는 이 지점 뒤의 턴과 다시 연 표만 다음 질문의 맥락으로 쓴다. 실패해도 화면은 그대로
  await fetch(`${CARD_URL}/agent/conversations/${encodeURIComponent(body.conversation_id)}/resume`, { method: "POST", headers: headers() }).catch(() => undefined);
  return true;
}

/** 불러온 답의 '표 다시 보기': 저장된 계획을 서버가 다시 조회해 그 말풍선에 표를 채운다(대화 기록·꼬리물기 없음, 모델 호출 없음). */
export async function replayTables(msgId: number): Promise<void> {
  const { conversationId, messages } = useChat.getState();
  const m = messages.find((x) => x.id === msgId);
  if (!CARD_URL || !conversationId || !m?.replay || m.replay.state === "loading") return;
  const rp = m.replay;
  const patch = (p: Partial<Msg>) => useChat.setState((s) => ({ messages: s.messages.map((x) => (x.id === msgId ? { ...x, ...p } : x)) }));
  patch({ replay: { ...rp, state: "loading" } });
  const got: ToolResultView[] = [];
  const notes: string[] = [];
  let details: string[] = [];
  for (const it of rp.items) {
    try {
      const r = await fetch(`${CARD_URL}/agent/conversations/${encodeURIComponent(conversationId)}/replay`, { method: "POST", headers: headers(), body: JSON.stringify({ seq: rp.seq, i: it.i }) });
      if (!r.ok) { notes.push(`${it.title || "표"}: 다시 조회하지 못했습니다.`); continue; }
      const b = (await r.json()) as { result: ToolResultView; details?: string[]; note?: string };
      got.push(b.result);
      if (b.note && !notes.includes(b.note)) notes.push(b.note);
      if (got.length === 1 && b.details?.length) details = b.details;
    } catch {
      notes.push(`${it.title || "표"}: 다시 조회하지 못했습니다.`);
    }
  }
  patch({ result: got[0], extra: got.slice(1), details: details.length ? details : undefined, replay: { ...rp, state: got.length ? "done" : "error", notes } });
}

/** 화면만 아는 반응(다르게 묻기·새 대화)을 서버 대화 기록의 마지막 답에 '검토 후보'로 남긴다(spec 323 계약 6절).
 *  서버 기록이 없으면(로컬·첫 질문 전) 보내지 않는다. 실패해도 화면 동작은 그대로다. */
export function sendSignal(kind: "rephrase" | "new_chat") {
  const cid = useChat.getState().conversationId;
  if (!CARD_URL || !cid) return;
  fetch(`${CARD_URL}/agent/signal`, { method: "POST", headers: headers(), body: JSON.stringify({ conversation_id: cid, kind }), keepalive: true }).catch(() => undefined);
}

/** "새 대화" 버튼: 신호를 남기고 화면 대화를 비운다(사용자 바뀜·시험 정리는 신호 없이 resetChat만). */
export function startNewChat() {
  sendSignal("new_chat");
  resetChat();
}

const busy = () => !!CARD_URL && useChat.getState().pending;

/** 요청 시간 제한(ms). 서버는 질문 하나를 AGENT_TIME_BUDGET(25초) 안에 끝내고, ALB 대기 한도는 120초다. 그보다 오래 '생각중'을 띄우지 않는다 */
export const REQUEST_TIMEOUT_MS = 60_000;

/** 시간 제한이 걸린 POST. 넘으면 AbortError로 끝난다 */
function postJson(url: string, body: unknown): Promise<Response> {
  const ctl = new AbortController();
  const t = window.setTimeout(() => ctl.abort(), REQUEST_TIMEOUT_MS);
  return fetch(url, { method: "POST", headers: headers(), body: JSON.stringify(body), signal: ctl.signal }).finally(() => window.clearTimeout(t));
}

/** 서버 오류를 사용자에게 보일 문장으로(날것의 'Internal Server Error' 대신). 카드 안내가 필요하면 offerCards */
export function friendlyError(e: Error, what: "ask" | "card"): { text: string; offerCards: boolean } {
  const s = e.message;
  // 카드도 늦으면 다른 카드를 고를 수 있게 카드 버튼을 보인다(2026-12-04: 사업장 범위 판정 카드가 늦어 고를 것이 없었다)
  if (e.name === "AbortError") return { text: "응답이 늦어 기다리지 않았습니다. 잠시 뒤 다시 시도해 주십시오." + (what === "ask" ? " 아래 카드로는 AI 없이 바로 조회할 수 있습니다." : " 범위를 좁히거나(굴뚝 하나·지역) 아래에서 다른 카드를 골라 주십시오."), offerCards: true };
  if (/^(500|502|503|504)$/.test(s) || /Internal Server Error|Bad Gateway|Service Unavailable|Gateway Timeout|Failed to fetch|NetworkError/i.test(s))
    return { text: "서버가 잠시 응답하지 않습니다. 잠시 뒤 다시 시도해 주십시오." + (what === "ask" ? " 아래 카드로도 확인할 수 있습니다." : ""), offerCards: what === "ask" };
  return { text: `${what === "ask" ? "에이전트 호출" : "카드 실행"} 실패: ${s}`, offerCards: false };
}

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
  /** 서버 대화 기록 id(운영 로그인에서만 온다) */
  conversation_id?: string;
  /** 연결 요약(여러 결과가 모두 정상일 때만 온다) */
  lead?: { by: string; text: string } | null;
  /** 꼬리물기 카드 1장(카드 경로와 같은 규칙, 2026-12-04부터 자유 입력 답에도 온다) */
  next?: NextCard | null;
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
      // 연결 요약은 빼고 결과 문장만 보낸다(서버 기록도 결과마다 한 줄이다: 직전 대화는 대상·기간을 알아내는 데만 쓴다)
      const body = m.lead?.text ? m.text.replace(m.lead.text, "").trim() : m.text;
      out.push({ q: prev.text, tool: m.plan.card, args: m.plan.args, result: (body.slice(0, 300) + (rows ? ` ${rows}` : "")).slice(0, 700) });
    }
  });
  return out.slice(-3);
}

/** 자유 입력: 서버(/agent/ask)가 가드 → 모델이 도구 선택 → 코드 검사 → 도구 실행 → 출력을 하고, 지나온 단계를 trace로 돌려준다. */
function askServer(text: string, _ctx: ChatContext) {
  const mine = epoch;
  useChat.setState({ pending: true });
  const reply = (m: Omit<Msg, "id" | "who">) => {
    if (mine !== epoch) return;
    useChat.setState({ pending: false });
    addMsg({ who: "agent", live: true, ...m });
  };
  const history = historyOf(useChat.getState().messages.slice(0, -1)); // 방금 한 질문은 뺀다
  // 화면 선택은 서버에 보내지 않는다(spec 325, 2026-12-04): 대상은 질문 글의 이름·직전 대화로만 정한다.
  // 서랍의 '이 굴뚝으로 묻기'로 열면 입력칸에 그 이름을 회색 제안으로 보여 주고(AgentWindow), 받아들인 이름만 질문 글로 간다.
  const context = {};
  // 서버 대화 기록이 있으면 대화 id만 보낸다(직전 대화는 서버가 기록으로 만든다). 없으면(첫 질문·로컬) 지금처럼 직전 3턴을 보낸다.
  const cid = useChat.getState().conversationId;
  postJson(`${CARD_URL}/agent/ask`, cid ? { message: text, context, conversation_id: cid } : { message: text, context, history })
    .then(async (r) => (r.ok ? r.json() : Promise.reject(new Error((await r.json().catch(() => null))?.detail ?? String(r.status)))))
    .then((r: AskReply) => {
      if (mine === epoch && r.conversation_id) useChat.setState({ conversationId: r.conversation_id });
      const results = r.results ?? [];
      reply({
        text: r.text,
        result: results[0],
        extra: results.slice(1),
        plan: (r.plan as unknown as QueryPlan) ?? undefined,
        pick: (r.pick as unknown as Msg["pick"]) ?? undefined,
        form: r.form ? { card: r.form.card, args: r.form.args, missing: r.form.missing } : undefined,
        path: r.trace?.steps ?? [],
        lead: r.lead ? { by: r.lead.by, text: r.lead.text } : undefined,
        next: r.next ?? undefined,
        offerCards: r.status === "unavailable" || r.status === "partial" || r.status === "limited", // 서버가 모델 실패·시간 상한·호출 상한으로 안내·부분 답을 보냈다(카드는 모델 없이 된다)
      });
    })
    .catch((e: Error) => reply(friendlyError(e, "ask")));
}

/** 카드 폼(또는 바로 보기)을 보냈을 때. 서버가 연결돼 있으면 도구를 실행하고, 아니면 만든 요청 계획만 보여 준다. */
export function postPlan(summary: string, plan: QueryPlan, source: CardSource = "help") {
  if (busy()) return;
  addMsg({ who: "user", text: summary });
  runPlan(plan, source, summary);
}

/** 이번 대화에서 실행한 계획 키(서버 응답의 plan_key). 꼬리물기가 같은 카드를 다시 권하지 않게 서버에 보낸다. 새 대화에서 비운다. */
let seen: string[] = [];
export const seenPlans = (): readonly string[] => seen;

function runPlan(plan: QueryPlan, source: CardSource = "help", summary = "") {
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
  const cid = useChat.getState().conversationId;
  const body = { plan, seen, source, summary: summary.slice(0, 500), ...(cid ? { conversation_id: cid } : {}) };
  postJson(`${CARD_URL}/agent/card`, body)
    .then(async (r) => (r.ok ? r.json() : Promise.reject(new Error((await r.json().catch(() => null))?.detail ?? String(r.status)))))
    .then((r: { result: ToolResultView; text: string; details?: string[]; engine?: Engine; catalog_version?: string; plan_key?: string | null; next?: NextCard | null; conversation_id?: string }) => {
      if (mine === epoch && r.plan_key && !seen.includes(r.plan_key)) seen = [...seen, r.plan_key].slice(-50);
      if (mine === epoch && r.conversation_id) useChat.setState({ conversationId: r.conversation_id });
      const res = r.result;
      if (res.status === "needs_input" && res.needs) {
        reply({ text: res.needs.message, pick: { plan, message: res.needs.message, options: res.needs.options, slot: res.needs.slot } });
        return;
      }
      const stale = r.catalog_version && r.catalog_version !== CATALOG_VERSION && res.status !== "ok"
        ? "\n\n화면의 카드 목록이 서버와 다릅니다. 새로고침하면 맞춰집니다." : "";
      reply({ text: r.text + stale, result: res, plan, engine: r.engine, details: r.details?.length ? r.details : undefined, next: r.next ?? undefined });
    })
    .catch((e: Error) => reply({ text: friendlyError(e, "card").text }));
}

/** 후보 중 하나를 골랐을 때: 같은 계획에 target을 넣어 다시 보낸다. */
export function pickTarget(pick: NonNullable<Msg["pick"]>, opt: { id: string; label: string }) {
  if (busy()) return;
  useChat.setState((s) => ({ messages: s.messages.map((x) => (x.pick === pick ? { ...x, pick: undefined } : x)) }));
  addMsg({ who: "user", text: opt.label });
  const slot = pick.slot === "target_b" ? "target_b" : "target"; // 서버가 정한 칸에만 넣는다(비교 카드의 두 번째 대상은 target_b)
  runPlan({ ...pick.plan, args: { ...pick.plan.args, [slot]: opt.id } }, "pick", opt.label); // 서버 기록에 '사용자가 고른 대상'으로 남는다
}
