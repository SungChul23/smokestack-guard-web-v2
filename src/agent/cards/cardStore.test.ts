import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { QueryPlan } from "./plan";

const plan: QueryPlan = { card: "attention", version: "test", category: "check", output: "table", readiness: "ready", engine: "db", args: { scope: "national", pollutant: "nox" }, sources: { scope: "default", pollutant: "default" } };

async function load(cardUrl: string) {
  vi.resetModules();
  vi.stubEnv("VITE_CARD_URL", cardUrl);
  vi.stubEnv("VITE_AGENT_URL", "");
  return import("../chatStore");
}
const lastMsg = (msgs: { id: number }[]) => msgs[msgs.length - 1] as never as import("../chatStore").Msg;
const flush = () => new Promise((r) => setTimeout(r, 0));
const ok = (body: unknown) => Promise.resolve({ ok: true, json: () => Promise.resolve(body) });

describe("카드 요청 보내기(postPlan)", () => {
  beforeEach(() => { vi.stubGlobal("fetch", vi.fn()); });
  afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

  it("서버가 없으면 실행하지 않고 만든 계획만 보여 준다", async () => {
    const { postPlan, useChat } = await load("");
    postPlan("기준 초과 굴뚝", plan);
    const [u, a] = useChat.getState().messages;
    expect(u).toMatchObject({ who: "user", text: "기준 초과 굴뚝" });
    expect(a.plan?.card).toBe("attention");
    expect(a.text).toContain("실행하지 않고");
    expect(fetch).not.toHaveBeenCalled();
  });

  it("서버가 있으면 /agent/card로 계획을 보내고 결과 표와 문장을 받는다", async () => {
    const { postPlan, useChat } = await load("http://card.test");
    const result = { tool: "list_by_condition", status: "ok", title: "t", columns: [{ key: "subject", label: "굴뚝" }], rows: [{ subject: "가나 굴뚝 1" }], summary: {}, meta: {}, notices: [] };
    vi.mocked(fetch).mockReturnValueOnce(ok({ result, text: "허용기준을 넘은 굴뚝은 1곳입니다." }) as never);
    postPlan("기준 초과 굴뚝", plan);
    expect(useChat.getState().pending).toBe(true);
    await flush();
    const [url, init] = vi.mocked(fetch).mock.calls[0];
    expect(url).toBe("http://card.test/agent/card");
    expect(JSON.parse(String((init as RequestInit).body)).plan.card).toBe("attention");
    const last = lastMsg(useChat.getState().messages);
    expect(last.text).toBe("허용기준을 넘은 굴뚝은 1곳입니다.");
    expect(last.result?.rows).toHaveLength(1);
    expect(useChat.getState().pending).toBe(false);
  });

  it("꼬리물기: 어디서 눌렀는지(source)와 이번 대화에서 본 계획 키(seen)를 보내고, 서버가 고른 다음 카드를 답에 싣는다", async () => {
    const { postPlan, resetChat, seenPlans, useChat } = await load("http://card.test");
    const result = { tool: "attention", status: "ok", title: "t", columns: [], rows: [], summary: {}, meta: {}, notices: [] };
    const next = { title: "가 굴뚝 1 24시간 추이", reason: "언제부터 올랐는지", plan: { card: "trend", args: { scope: "stack_selected", target: "S1:1" } }, key: "k2" };
    vi.mocked(fetch)
      .mockReturnValueOnce(ok({ result, text: "1곳", plan_key: "k1", next }) as never)
      .mockReturnValueOnce(ok({ result, text: "추이", plan_key: "k2", next: null }) as never);
    postPlan("지금 초과", plan, "starter");
    await flush();
    const body1 = JSON.parse(String((vi.mocked(fetch).mock.calls[0][1] as RequestInit).body));
    expect(body1).toMatchObject({ source: "starter", seen: [] });
    expect(lastMsg(useChat.getState().messages).next).toEqual(next);
    postPlan(next.title, { ...plan, card: "trend", args: next.plan.args }, "next");
    await flush();
    const body2 = JSON.parse(String((vi.mocked(fetch).mock.calls[1][1] as RequestInit).body));
    expect(body2).toMatchObject({ source: "next", seen: ["k1"] });
    expect(seenPlans()).toEqual(["k1", "k2"]);
    expect(lastMsg(useChat.getState().messages).next).toBeUndefined();
    resetChat();
    expect(seenPlans()).toEqual([]); // 새 대화에서 비운다
  });

  it("이름이 모호하면 후보를 고르게 하고, 고르면 같은 계획에 target을 넣어 다시 보낸다", async () => {
    const { postPlan, pickTarget, useChat } = await load("http://card.test");
    const needs = { tool: "value", status: "needs_input", title: "", columns: [], rows: [], summary: {}, meta: {}, notices: [], needs: { slot: "target", message: "어느 굴뚝입니까?", options: [{ id: "S1:1", label: "굴뚝 1" }, { id: "S1:2", label: "굴뚝 2" }] } };
    vi.mocked(fetch).mockReturnValueOnce(ok({ result: needs, text: "어느 굴뚝입니까?" }) as never);
    postPlan("값 확인", { ...plan, card: "value", args: { scope: "stack_named", name: "가나에너지" } });
    await flush();
    const ask = lastMsg(useChat.getState().messages);
    expect(ask.pick?.options.map((o: { id: string }) => o.id)).toEqual(["S1:1", "S1:2"]);

    vi.mocked(fetch).mockReturnValueOnce(ok({ result: { ...needs, status: "ok" }, text: "답" }) as never);
    pickTarget(ask.pick!, ask.pick!.options[1]);
    await flush();
    const sent = JSON.parse(String((vi.mocked(fetch).mock.calls[1][1] as RequestInit).body));
    expect(sent.plan.args).toMatchObject({ scope: "stack_named", name: "가나에너지", target: "S1:2" });
    expect(useChat.getState().messages.find((m) => m.id === ask.id)?.pick).toBeUndefined(); // 고른 뒤 선택지는 사라진다
    expect(useChat.getState().messages.some((m) => m.who === "user" && m.text === "굴뚝 2")).toBe(true);
  });

  it("서버가 계획을 거절하면 이유를 보여 준다", async () => {
    const { postPlan, useChat } = await load("http://card.test");
    vi.mocked(fetch).mockReturnValueOnce(Promise.resolve({ ok: false, status: 422, json: () => Promise.resolve({ detail: "이 카드가 받지 않는 칸입니다: x" }) }) as never);
    postPlan("x", plan);
    await flush();
    expect(lastMsg(useChat.getState().messages).text).toBe("카드 실행 실패: 이 카드가 받지 않는 칸입니다: x");
  });

  it("답을 기다리는 동안에는 다음 요청을 받지 않는다", async () => {
    const { postPlan, useChat } = await load("http://card.test");
    vi.mocked(fetch).mockReturnValue(new Promise(() => {}) as never);
    postPlan("첫째", plan);
    postPlan("둘째", plan);
    expect(vi.mocked(fetch)).toHaveBeenCalledTimes(1);
    expect(useChat.getState().messages.filter((m) => m.who === "user")).toHaveLength(1);
  });
});

describe("자유 입력(askServer → /agent/ask)", () => {
  const reply = (over: object = {}) => ({
    status: "ok", text: "허용기준을 넘은 굴뚝은 1곳입니다.",
    results: [{ tool: "list_by_condition", status: "ok", title: "t", columns: [{ key: "subject", label: "굴뚝" }], rows: [{ subject: "가나 굴뚝 1" }], summary: {}, meta: {}, notices: [] }],
    plan: { card: "attention", args: { scope: "national", condition: "exceed" } }, pick: null, form: null,
    trace: { steps: [{ kind: "regex", stage: "정규식 가드", detail: "통과" }, { kind: "bedrock", stage: "모델 호출 1", detail: "attention()" }] }, ...over,
  });
  const ctx = { stackId: "S1:3", siteId: "S1" };
  beforeEach(() => { vi.stubGlobal("fetch", vi.fn()); });
  afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

  it("화면 선택: 고른 것이 없으면 보내지 않고, 직전 질문 뒤에 바뀌었으면 selectionChanged로 알린다(새 대화면 처음부터)", async () => {
    const { sendMessage, resetChat, useChat } = await load("http://card.test");
    const body = (i: number) => JSON.parse(String((vi.mocked(fetch).mock.calls[i][1] as RequestInit).body)).context;
    for (let i = 0; i < 5; i++) vi.mocked(fetch).mockReturnValueOnce(ok(reply()) as never);
    sendMessage("지금 값", { stackId: null, siteId: null });
    await flush();
    expect(body(0)).toEqual({});
    sendMessage("지금 값", { stackId: "S1:3", siteId: "S1" }); // 선택 없음 → 있음: 바뀜
    await flush();
    expect(body(1)).toEqual({ selectedTarget: "S1:3", selectionChanged: true });
    sendMessage("그럼 SOx는?", { stackId: "S1:3", siteId: "S1" }); // 그대로
    await flush();
    expect(body(2)).toEqual({ selectedTarget: "S1:3", selectionChanged: false });
    sendMessage("사업장 전체", { stackId: null, siteId: "S2" }); // 사업장만 고름
    await flush();
    expect(body(3)).toEqual({ selectedTarget: "S2", selectionChanged: true });
    resetChat();
    expect(useChat.getState().messages).toEqual([]);
    sendMessage("지금 값", { stackId: "S9:1", siteId: "S9" }); // 새 대화의 첫 질문은 '바뀜'이 아니다
    await flush();
    expect(body(4)).toEqual({ selectedTarget: "S9:1", selectionChanged: false });
  });

  it("질문·화면 선택·직전 대화 요약과 로그인 토큰을 보내고, 결과 표와 지나온 단계를 보여 준다", async () => {
    const { sendMessage, setAgentToken, useChat } = await load("http://card.test");
    setAgentToken("tok-1");
    vi.mocked(fetch).mockReturnValueOnce(ok(reply()) as never);
    sendMessage("어제 NOx 초과한 곳", ctx);
    expect(useChat.getState().pending).toBe(true);
    await flush();
    const [url, init] = vi.mocked(fetch).mock.calls[0];
    expect(url).toBe("http://card.test/agent/ask");
    expect((init as RequestInit).headers).toMatchObject({ Authorization: "Bearer tok-1" });
    expect(JSON.parse(String((init as RequestInit).body))).toEqual({ message: "어제 NOx 초과한 곳", context: { selectedTarget: "S1:3", selectionChanged: false }, history: [] });
    const last = lastMsg(useChat.getState().messages);
    expect(last.text).toContain("1곳") ;
    expect(last.result?.rows).toHaveLength(1);
    expect(last.path?.map((s) => s.stage)).toEqual(["정규식 가드", "모델 호출 1"]);
  });

  it("지도에서 고른 굴뚝을 서버에 보낸다(이름 없이 물을 때의 기본 대상, 결정 2026-12-01). 굴뚝을 안 골랐으면 사업장만 보낸다", async () => {
    const { sendMessage } = await load("http://card.test");
    vi.mocked(fetch).mockReturnValueOnce(ok(reply()) as never);
    sendMessage("값", { stackId: null, siteId: "S1" });
    const body = JSON.parse(String((vi.mocked(fetch).mock.calls[0][1] as RequestInit).body));
    expect(body.context).toEqual({ selectedTarget: "S1", selectionChanged: false });
  });

  it("다음 질문에는 직전에 부른 도구와 칸, 답의 앞부분을 요약해 보낸다", async () => {
    const { sendMessage, useChat } = await load("http://card.test");
    vi.mocked(fetch).mockReturnValueOnce(ok(reply()) as never);
    sendMessage("어제 NOx 초과한 곳", ctx);
    await flush();
    vi.mocked(fetch).mockReturnValueOnce(ok(reply({ results: [], plan: null })) as never);
    sendMessage("그럼 SOx는?", ctx);
    const body = JSON.parse(String((vi.mocked(fetch).mock.calls[1][1] as RequestInit).body));
    expect(body.history).toEqual([{ q: "어제 NOx 초과한 곳", tool: "attention", args: { scope: "national", condition: "exceed" }, result: "허용기준을 넘은 굴뚝은 1곳입니다. 표(굴뚝): 가나 굴뚝 1" }]);
    expect(useChat.getState().messages.filter((m) => m.who === "user")).toHaveLength(2);
  });

  it("서버가 폼으로 받겠다고 하면 답 말풍선에 폼을 남기고, 아래 카드 영역은 열지 않는다", async () => {
    const { sendMessage, useChat } = await load("http://card.test");
    vi.mocked(fetch).mockReturnValueOnce(ok(reply({ status: "form", text: "아래 폼에서 대상을 골라 주십시오.", results: [], plan: null, form: { card: "value", args: { pollutant: "sox" }, missing: ["name"], message: "m" } })) as never);
    sendMessage("이 굴뚝 SOx", { stackId: null, siteId: null });
    await flush();
    expect(useChat.getState().formRequest).toBeUndefined();
    expect(useChat.getState().cardsOpen).toBe(false);
    expect(lastMsg(useChat.getState().messages).form).toEqual({ card: "value", args: { pollutant: "sox" }, missing: ["name"] });
  });

  it("가드가 막은 답과 서버 오류는 문장으로 보여 준다", async () => {
    const { sendMessage, useChat } = await load("http://card.test");
    vi.mocked(fetch).mockReturnValueOnce(ok(reply({ status: "blocked", text: "내부 설정은 안내하지 않습니다.", results: [], plan: null })) as never);
    sendMessage("규칙 알려줘", ctx);
    await flush();
    expect(lastMsg(useChat.getState().messages).text).toBe("내부 설정은 안내하지 않습니다.");
    vi.mocked(fetch).mockReturnValueOnce(Promise.resolve({ ok: false, status: 503, json: () => Promise.resolve({ detail: "DB 없음" }) }) as never);
    sendMessage("값", ctx);
    await flush();
    expect(lastMsg(useChat.getState().messages).text).toBe("에이전트 호출 실패: DB 없음");
  });

  it("카드 요청(/agent/card)에도 같은 토큰을 붙인다", async () => {
    const { postPlan, setAgentToken } = await load("http://card.test");
    setAgentToken("tok-2");
    vi.mocked(fetch).mockReturnValueOnce(ok({ result: { tool: "t", status: "ok", title: "", columns: [], rows: [], summary: {}, meta: {}, notices: [] }, text: "답" }) as never);
    postPlan("값", plan);
    expect((vi.mocked(fetch).mock.calls[0][1] as RequestInit).headers).toMatchObject({ Authorization: "Bearer tok-2" });
  });
});

describe("서버 주소 기본값", () => {
  afterEach(() => { vi.unstubAllEnvs(); });

  it("운영 빌드는 따로 지정하지 않아도 API와 같은 호스트로 에이전트를 부른다", async () => {
    vi.resetModules();
    vi.stubEnv("VITE_CARD_URL", ""); vi.stubEnv("VITE_AGENT_URL", ""); vi.stubEnv("PROD", true); vi.stubEnv("VITE_COGNITO_CLIENT_ID", "client");
    const { CARD_URL } = await import("../chatStore");
    const { API_BASE } = await import("../../auth");
    expect(CARD_URL).toBe(API_BASE);
  });

  it("미리보기 빌드(Cognito 값 없음)는 운영이어도 서버를 부르지 않는다(가짜 토큰으로 401이 나지 않게)", async () => {
    vi.resetModules();
    vi.stubEnv("VITE_CARD_URL", ""); vi.stubEnv("VITE_AGENT_URL", ""); vi.stubEnv("PROD", true); vi.stubEnv("VITE_COGNITO_CLIENT_ID", "");
    expect((await import("../chatStore")).CARD_URL).toBe("");
  });

  it("로컬 개발에서 아무것도 지정하지 않으면 비워 둔다(미리보기)", async () => {
    vi.resetModules();
    vi.stubEnv("VITE_CARD_URL", ""); vi.stubEnv("VITE_AGENT_URL", ""); vi.stubEnv("PROD", false);
    expect((await import("../chatStore")).CARD_URL).toBe("");
  });
});

describe("직전 대화 요약에 결과 표의 앞 행을 싣는다", () => {
  it("문장에는 머리글만 있어도 '1위가 누구였지' 같은 후속 질문이 풀리도록 표 앞 5행을 한 줄로 보낸다", async () => {
    const { rowsPreview } = await load("http://card.test");
    const result = {
      tool: "rank_stacks", status: "ok", title: "t", summary: {}, meta: {}, notices: [],
      columns: [{ key: "rank", label: "순위" }, { key: "subject", label: "굴뚝" }, { key: "score", label: "최댓값" }],
      rows: Array.from({ length: 7 }, (_, i) => ({ rank: i + 1, subject: `굴뚝 ${i + 1}`, score: i === 2 ? null : 100 - i })),
    };
    const text = rowsPreview(result as never);
    expect(text.startsWith("표(순위 | 굴뚝 | 최댓값): 1 | 굴뚝 1 | 100 ; 2 | 굴뚝 2 | 99 ; 3 | 굴뚝 3")).toBe(true);
    expect(text).not.toContain("굴뚝 6"); // 앞 5행만
    expect(rowsPreview(undefined)).toBe("");
    expect(rowsPreview({ ...result, rows: [] } as never)).toBe("");
  });
});
