// spec 323: 대화 id 주고받기·탭 보관소(새로고침에 이어 가기)·사용자 바뀜·새 대화
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { QueryPlan } from "./cards/plan";

async function load(cardUrl = "http://agent.test") {
  vi.resetModules();
  vi.stubEnv("VITE_CARD_URL", cardUrl);
  vi.stubEnv("VITE_AGENT_URL", "");
  return import("./chatStore");
}
const flush = () => new Promise((r) => setTimeout(r, 0));
const ok = (body: unknown) => Promise.resolve({ ok: true, json: () => Promise.resolve(body) });
const jwt = (sub: string) => `h.${btoa(JSON.stringify({ sub })).replace(/=+$/, "")}.s`;
const reply = (extra: Record<string, unknown> = {}) => ok({ status: "ok", text: "답", results: [], plan: null, trace: { steps: [] }, ...extra });
const bodyOf = (i: number) => JSON.parse(String((vi.mocked(fetch).mock.calls[i][1] as RequestInit).body));
const plan: QueryPlan = { card: "value", version: "t", category: "stack", output: "table", readiness: "ready", engine: "db", args: { scope: "stack_selected", target: "S1:1" }, sources: {} };

describe("대화 id(서버 대화 기록)", () => {
  beforeEach(() => { sessionStorage.clear(); vi.stubGlobal("fetch", vi.fn()); });
  afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

  it("첫 질문은 직전 대화 글을 보내고, 받은 대화 id가 생기면 다음부터는 id만 보낸다", async () => {
    const { sendMessage, setAgentToken, useChat } = await load();
    setAgentToken(jwt("user-A"));
    vi.mocked(fetch).mockReturnValueOnce(reply({ conversation_id: "c1" }) as never).mockReturnValueOnce(reply({ conversation_id: "c1" }) as never);
    sendMessage("지금 값", { stackId: "S1:1", siteId: "S1" });
    await flush();
    expect(bodyOf(0)).toHaveProperty("history");
    expect(bodyOf(0)).not.toHaveProperty("conversation_id");
    expect(useChat.getState().conversationId).toBe("c1");
    sendMessage("어제는?", { stackId: "S1:1", siteId: "S1" });
    await flush();
    expect(bodyOf(1)).toMatchObject({ message: "어제는?", conversation_id: "c1" });
    expect(bodyOf(1)).not.toHaveProperty("history");
  });

  it("서버가 대화 id를 주지 않으면(로컬) 계속 직전 대화 글을 보낸다", async () => {
    const { sendMessage, setAgentToken } = await load();
    setAgentToken("dev-local");
    vi.mocked(fetch).mockReturnValue(reply() as never);
    sendMessage("지금 값");
    await flush();
    sendMessage("어제는?");
    await flush();
    expect(bodyOf(1)).toHaveProperty("history");
    expect(bodyOf(1)).not.toHaveProperty("conversation_id");
  });

  it("카드와 두 후보 선택도 대화 id·보인 요약을 보내고, 고른 후보는 source=pick", async () => {
    const { postPlan, pickTarget, setAgentToken, useChat } = await load();
    setAgentToken(jwt("user-A"));
    useChat.setState({ conversationId: "c9" });
    const result = { tool: "value", status: "ok", title: "t", columns: [], rows: [], summary: {}, meta: {}, notices: [] };
    vi.mocked(fetch).mockReturnValue(ok({ result, text: "값", conversation_id: "c9" }) as never);
    postPlan("가나에너지 지금 값", plan, "help");
    await flush();
    expect(bodyOf(0)).toMatchObject({ conversation_id: "c9", summary: "가나에너지 지금 값", source: "help" });
    pickTarget({ plan, message: "어느 쪽?", options: [] }, { id: "S2:1", label: "다라화학 굴뚝 1 (방금 고른 곳)" });
    await flush();
    expect(bodyOf(1)).toMatchObject({ source: "pick", summary: "다라화학 굴뚝 1 (방금 고른 곳)", conversation_id: "c9" });
    expect(bodyOf(1).plan.args.target).toBe("S2:1");
  });
});

describe("탭 보관소(새로고침에 이어 가기)", () => {
  beforeEach(() => { sessionStorage.clear(); vi.stubGlobal("fetch", vi.fn()); });
  afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

  it("같은 사용자면 새로고침 뒤 말풍선과 대화 id가 되살아나고, 글을 다시 흘리지 않는다", async () => {
    let m = await load();
    m.setAgentToken(jwt("user-A"));
    vi.mocked(fetch).mockReturnValue(reply({ conversation_id: "c1", results: [{ tool: "trend", status: "ok", title: "t", columns: [], rows: [], summary: { series: [1, 2, 3], chart: { granularity: "slot", stacks: [1] } }, meta: {}, notices: [] }] }) as never);
    m.sendMessage("24시간 추이");
    await flush();
    m = await load(); // 새로고침: 모듈을 새로 읽는다(보관소는 그대로)
    m.setAgentToken(jwt("user-A"));
    const s = m.useChat.getState();
    expect(s.conversationId).toBe("c1");
    expect(s.messages.map((x) => x.text)).toEqual(["24시간 추이", "답"]);
    expect(s.messages.every((x) => x.restored)).toBe(true);
    const saved = sessionStorage.getItem(m.SESSION_KEY) ?? "";
    expect(saved).not.toContain('"series"'); // 큰 시계열은 보관하지 않는다
    expect(saved).toContain('"granularity"');
  });

  it("보관소의 사용자와 지금 사용자가 다르면 지운다(공용 PC)", async () => {
    let m = await load();
    m.setAgentToken(jwt("user-A"));
    vi.mocked(fetch).mockReturnValue(reply({ conversation_id: "c1" }) as never);
    m.sendMessage("지금 값");
    await flush();
    m = await load();
    m.setAgentToken(jwt("user-B"));
    expect(m.useChat.getState().messages).toEqual([]);
    expect(m.useChat.getState().conversationId).toBeUndefined();
    expect(sessionStorage.getItem(m.SESSION_KEY)).toBeNull();
  });

  it("새 대화·로그아웃은 보관소와 대화 id를 비운다", async () => {
    const m = await load();
    m.setAgentToken(jwt("user-A"));
    vi.mocked(fetch).mockReturnValue(reply({ conversation_id: "c1" }) as never);
    m.sendMessage("지금 값");
    await flush();
    expect(sessionStorage.getItem(m.SESSION_KEY)).not.toBeNull();
    m.resetChat();
    expect(m.useChat.getState().conversationId).toBeUndefined();
    expect(sessionStorage.getItem(m.SESSION_KEY)).toBeNull();
    m.sendMessage("다시");
    await flush();
    m.clearChatSession();
    expect(sessionStorage.getItem(m.SESSION_KEY)).toBeNull();
  });

  it("최근 40개만 보관한다", async () => {
    const m = await load("");
    m.setAgentToken(jwt("user-A"));
    m.useChat.setState({ messages: Array.from({ length: 50 }, (_, i) => ({ id: i + 1, who: "user" as const, text: `q${i}` })) });
    const saved = JSON.parse(sessionStorage.getItem(m.SESSION_KEY) ?? "{}");
    expect(saved.messages).toHaveLength(40);
    expect(saved.messages[0].text).toBe("q10");
  });

  it("토큰의 sub를 읽는다(JWT가 아니면 null)", async () => {
    const m = await load();
    expect(m.subOf(jwt("abc-123"))).toBe("abc-123");
    expect(m.subOf("dev-local")).toBeNull();
    expect(m.subOf(undefined)).toBeNull();
  });
});

describe("반응 신호(검토 후보)", () => {
  beforeEach(() => { sessionStorage.clear(); vi.stubGlobal("fetch", vi.fn()); });
  afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

  it("새 대화 버튼은 비우기 전에 그 대화 id로 new_chat 신호를 보낸다", async () => {
    const { sendMessage, setAgentToken, startNewChat, useChat } = await load();
    setAgentToken(jwt("user-A"));
    vi.mocked(fetch).mockReturnValue(reply({ conversation_id: "c1" }) as never);
    sendMessage("지금 값", { stackId: "S1:1", siteId: "S1" });
    await flush();
    startNewChat();
    const [url, init] = vi.mocked(fetch).mock.calls[1];
    expect(String(url)).toBe("http://agent.test/agent/signal");
    expect(JSON.parse(String((init as RequestInit).body))).toEqual({ conversation_id: "c1", kind: "new_chat" });
    expect(useChat.getState().messages).toHaveLength(0);
  });

  it("서버 대화 기록이 없으면(로컬·첫 질문 전) 신호를 보내지 않는다", async () => {
    const { sendSignal } = await load();
    sendSignal("rephrase");
    expect(fetch).not.toHaveBeenCalled();
  });
});
