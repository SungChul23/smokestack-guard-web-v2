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

describe("연결 요약·AI 표시", () => {
  beforeEach(() => { sessionStorage.clear(); vi.stubGlobal("fetch", vi.fn()); });
  afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

  it("자유 입력 답의 연결 요약을 받아 두고, 로컬 직전 대화 글에서는 요약을 뺀다", async () => {
    const { historyOf, sendMessage, setAgentToken, useChat } = await load();
    setAgentToken("dev-local");
    const lead = "가나에너지(주) 굴뚝 1의 지금 값은 기준을 넘지 않았습니다.";
    vi.mocked(fetch).mockReturnValue(reply({ text: `${lead}\n\n가나에너지(주) 굴뚝 1\nNOx 20.00 ppm`, lead: { by: "model", text: lead }, plan: { card: "value", args: {} } }) as never);
    sendMessage("NOx랑 SOx", { stackId: null, siteId: null });
    await flush();
    const msgs = useChat.getState().messages;
    expect(msgs[1].lead).toEqual({ by: "model", text: lead });
    const h = historyOf(msgs);
    expect(h[0].result.startsWith("가나에너지(주) 굴뚝 1\nNOx 20.00 ppm")).toBe(true);
    expect(h[0].result).not.toContain("넘지 않았습니다");
  });

  it("자유 입력 답에도 꼬리물기 카드가 오면 받아 둔다(2026-12-04)", async () => {
    const { sendMessage, setAgentToken, useChat } = await load();
    setAgentToken("dev-local");
    const next = { title: "가나에너지(주) 굴뚝 1 24시간 추이", reason: "흐름으로 보기", plan: { card: "trend", args: { period: "h24" } }, key: "k1" };
    vi.mocked(fetch).mockReturnValue(reply({ text: "가나에너지(주) 굴뚝 1\nNOx 20.00 ppm", plan: { card: "value", args: {} }, next }) as never);
    sendMessage("가나에너지 1번 지금 값", { stackId: null, siteId: null });
    await flush();
    expect(useChat.getState().messages[1].next).toEqual(next);
  });

  it("법령 요약을 AI가 썼는지: 카드는 engine, 자유 입력은 search_law 결과의 model로 본다(고정 답은 아님)", async () => {
    const { lawByAi } = await load();
    const law = (model: string | null) => ({ tool: "search_law", status: "ok" as const, title: "t", columns: [], rows: [], summary: { model }, meta: {}, notices: [] });
    expect(lawByAi({ id: 1, who: "agent", text: "", result: { tool: "stack_value", status: "ok" as const, title: "t", columns: [], rows: [], summary: {}, meta: {}, notices: [] }, extra: [law("haiku")] })).toBe(true);
    expect(lawByAi({ id: 2, who: "agent", text: "", result: law(null) })).toBe(false);
    expect(lawByAi({ id: 3, who: "agent", text: "", engine: "law_search", result: law(null) })).toBe(false); // 원문 그대로 보인 조문·용어 카드
    expect(lawByAi({ id: 4, who: "agent", text: "", engine: "law_search", result: law("haiku") })).toBe(true);
  });
});

describe("모델·서버 실패 안내(날것의 오류 대신)", () => {
  beforeEach(() => { sessionStorage.clear(); vi.stubGlobal("fetch", vi.fn()); });
  afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

  it("서버 500이면 안내 문장과 '카드로 묻기'를 보여 준다", async () => {
    const { sendMessage, setAgentToken, useChat } = await load();
    setAgentToken("dev-local");
    vi.mocked(fetch).mockReturnValue(Promise.resolve({ ok: false, status: 500, json: () => Promise.resolve({ detail: "Internal Server Error" }) }) as never);
    sendMessage("어제 초과", { stackId: null, siteId: null });
    await flush();
    const m = useChat.getState().messages[1];
    expect(m.text).toContain("서버가 잠시 응답하지 않습니다");
    expect(m.text).not.toContain("Internal Server Error");
    expect(m.offerCards).toBe(true);
  });

  it("서버가 모델 실패로 안내(unavailable)·부분 답(partial)을 보내면 카드 안내를 붙인다", async () => {
    const { sendMessage, setAgentToken, useChat } = await load();
    setAgentToken("dev-local");
    vi.mocked(fetch).mockReturnValue(reply({ status: "unavailable", text: "지금 AI 응답이 원활하지 않아" }) as never);
    sendMessage("어제 초과", { stackId: null, siteId: null });
    await flush();
    expect(useChat.getState().messages[1].offerCards).toBe(true);
  });

  it("시간 제한(AbortError)·권한 오류를 나눠 안내한다", async () => {
    const { friendlyError } = await load();
    const abort = Object.assign(new Error("aborted"), { name: "AbortError" });
    expect(friendlyError(abort, "ask")).toMatchObject({ offerCards: true });
    expect(friendlyError(abort, "ask").text).toContain("응답이 늦어");
    expect(friendlyError(abort, "card")).toMatchObject({ offerCards: true }); // 카드가 늦어도 다른 카드를 고를 수 있게
    expect(friendlyError(abort, "card").text).toContain("범위를 좁히거나");
    expect(friendlyError(new Error("로그인이 필요합니다"), "card")).toEqual({ text: "카드 실행 실패: 로그인이 필요합니다", offerCards: false });
  });
});

describe("후보 고르기 칸", () => {
  beforeEach(() => { sessionStorage.clear(); vi.stubGlobal("fetch", vi.fn()); });
  afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

  it("비교 카드의 두 번째 대상 후보는 target_b 칸에 넣어 다시 보낸다(첫 대상 target은 그대로)", async () => {
    const { pickTarget, postPlan, setAgentToken, useChat } = await load();
    setAgentToken("dev-local");
    const cmp: QueryPlan = { ...plan, card: "compare", args: { scope: "stack_selected", target: "S1:1", compare_by: "target", name_b: "가나" } };
    vi.mocked(fetch)
      .mockReturnValueOnce(ok({ result: { tool: "compare", status: "needs_input", title: "", columns: [], rows: [], summary: {}, meta: {}, notices: [], needs: { slot: "target_b", message: "비교할 두 번째 대상: 어느 사업장입니까?", options: [{ id: "S1", label: "가나에너지(주)" }] } }, text: "" }) as never)
      .mockReturnValueOnce(ok({ result: { tool: "compare", status: "ok", title: "비교", columns: [], rows: [], summary: {}, meta: {}, notices: [] }, text: "비교" }) as never);
    postPlan("가나에너지 1번 vs 가나", cmp, "help");
    await flush();
    const msgs = useChat.getState().messages;
    const asked = msgs[msgs.length - 1];
    expect(asked.pick?.slot).toBe("target_b");
    pickTarget(asked.pick!, { id: "S1", label: "가나에너지(주)" });
    await flush();
    expect(bodyOf(1).plan.args).toMatchObject({ target: "S1:1", target_b: "S1" });
  });
});

describe("내 최근 대화 불러오기", () => {
  beforeEach(() => { sessionStorage.clear(); vi.stubGlobal("fetch", vi.fn()); });
  afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

  it("목록을 받고, 고른 대화를 되살려 그 대화 id로 이어 간다", async () => {
    const { listConversations, loadConversation, sendMessage, setAgentToken, useChat } = await load();
    setAgentToken(jwt("user-A"));
    vi.mocked(fetch)
      .mockReturnValueOnce(ok({ enabled: true, items: [{ conversation_id: "c7", title: "지금 NOx 값", started_at: "2026-12-03T10:00:00+00:00", last_at: "2026-12-03T10:05:00+00:00", turns: 2 }] }) as never)
      .mockReturnValueOnce(ok({ conversation_id: "c7", messages: [{ who: "user", text: "지금 NOx 값" }, { who: "agent", text: "가나에너지(주) 굴뚝 1 …" }] }) as never)
      .mockReturnValueOnce(ok({ ok: true }) as never) // 이어 가기 시작(resume)
      .mockReturnValueOnce(reply({ conversation_id: "c7" }) as never);
    const list = await listConversations();
    expect(list.items[0].conversation_id).toBe("c7");
    expect(await loadConversation("c7")).toBe(true);
    const s = useChat.getState();
    expect(s.conversationId).toBe("c7");
    expect(s.messages.map((m) => m.who)).toEqual(["user", "agent", "agent"]);
    expect(s.messages.every((m) => m.restored)).toBe(true);
    expect(s.messages[2].text).toContain("이전 대화를 불러왔습니다");
    expect(String(vi.mocked(fetch).mock.calls[2][0])).toContain("/agent/conversations/c7/resume"); // 불러온 지점부터 맥락을 새로(결정 A)
    sendMessage("그럼 SOx는?", { stackId: null, siteId: null });
    await flush();
    expect(bodyOf(3)).toMatchObject({ message: "그럼 SOx는?", conversation_id: "c7" });
  });

  it("남의 대화·지워진 대화(404)는 불러오지 않고 지금 대화를 그대로 둔다", async () => {
    const { loadConversation, setAgentToken, useChat } = await load();
    setAgentToken(jwt("user-A"));
    useChat.setState({ messages: [{ id: 1, who: "user", text: "지금 대화" }], conversationId: "mine" });
    vi.mocked(fetch).mockReturnValueOnce(Promise.resolve({ ok: false, status: 404, json: () => Promise.resolve({}) }) as never);
    expect(await loadConversation("other")).toBe(false);
    expect(useChat.getState().conversationId).toBe("mine");
  });
  it("법령 답은 저장된 근거 표를 바로 붙이고, 조회 답은 '표 다시 보기'로 그 자리에 표를 채운다", async () => {
    const { loadConversation, replayTables, setAgentToken, useChat } = await load();
    setAgentToken(jwt("user-A"));
    const table = { tool: "rank", status: "ok", title: "어제 NOx 순위", columns: [], rows: [{ a: 1 }], summary: {}, meta: {}, notices: [] };
    vi.mocked(fetch)
      .mockReturnValueOnce(ok({ conversation_id: "c8", messages: [
        { seq: 0, who: "user", text: "어제 NOx 제일 높은 곳" },
        { seq: 1, who: "agent", text: "1위는 …", replays: [{ i: 0, title: "어제 NOx 순위" }], law: [] },
        { seq: 3, who: "agent", text: "제16조 원문 …", replays: [], law: [{ title: "대기환경보전법 제16조", rows: [{ n: 1, source: "대기환경보전법 제16조", excerpt: "제16조(배출허용기준) …" }], notices: [] }] },
      ] }) as never)
      .mockReturnValueOnce(ok({ ok: true }) as never) // resume
      .mockReturnValueOnce(ok({ result: table, details: [], note: "그때 본 날(2026-12-02) 기준으로 다시 조회했습니다." }) as never);
    await loadConversation("c8");
    const [, rankMsg, lawMsg] = useChat.getState().messages;
    expect(lawMsg.result?.rows[0]).toMatchObject({ source: "대기환경보전법 제16조" });
    expect(lawMsg.replay).toBeUndefined();
    expect(rankMsg.result).toBeUndefined();
    expect(rankMsg.replay).toMatchObject({ seq: 1, state: "idle" });
    await replayTables(rankMsg.id);
    const after = useChat.getState().messages[1];
    expect(String(vi.mocked(fetch).mock.calls[2][0])).toContain("/agent/conversations/c8/replay");
    expect(bodyOf(2)).toEqual({ seq: 1, i: 0 });
    expect(after.result?.title).toBe("어제 NOx 순위");
    expect(after.replay).toMatchObject({ state: "done", notes: ["그때 본 날(2026-12-02) 기준으로 다시 조회했습니다."] });
  });
});
