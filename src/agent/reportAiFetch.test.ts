import { afterEach, describe, expect, it, vi } from "vitest";

// 리포트 PDF의 AI 요약 요청(2026-12-04): 리포트 숫자만 보내고, 실패·시간 초과는 failed로(인쇄는 막지 않는다)
async function load() {
  vi.resetModules();
  vi.stubEnv("VITE_CARD_URL", "http://agent.test");
  vi.stubEnv("VITE_AGENT_URL", "");
  return import("./reportExport");
}

describe("fetchReportAi", () => {
  afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); vi.resetModules(); });

  const result = {
    tool: "period_report", status: "ok" as const, title: "t", columns: [], notices: [], meta: {},
    rows: [{ stack_key: "k1", subject: "가나에너지(주) 굴뚝 1", nox_max: 60, nox_limit: 50, nox_exceed: 2, nox_rate: 89.6, nox_gap_min: 150, sox_max: 5 }],
    summary: { sections: { overview: { target: "가나에너지(주)", period_label: "하루", as_of: "2026-11-12 11:30" }, reception: { rate: { nox: 94.8 } }, change: { items: { nox: { exceed_now: 2, exceed_prev: 0, max_now: 60 } } } } },
  };

  it("리포트 숫자만 보내고 서버 응답을 그대로 돌려준다", async () => {
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ status: "ok", summary: "요약" }) });
    vi.stubGlobal("fetch", fetchMock);
    const { fetchReportAi } = await load();
    expect(await fetchReportAi(result as never)).toEqual({ status: "ok", summary: "요약" });
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("http://agent.test/agent/report/ai");
    const body = JSON.parse(init.body);
    expect(body.rows[0]).toEqual({ stack_key: "k1", subject: "가나에너지(주) 굴뚝 1", nox_max: 60, nox_limit: 50, nox_exceed: 2, nox_rate: 89.6, sox_max: 5 }); // 빈 칸(undefined)은 보내지 않고, 빈 구간 같은 다른 칸도 보내지 않는다
    expect(body.change).toEqual({ nox: { exceed_now: 2, exceed_prev: 0 } });
  });

  it("늦으면 기다리지 않고 failed", async () => {
    vi.stubGlobal("fetch", vi.fn((_u: string, init: { signal: AbortSignal }) => new Promise((_ok, no) => init.signal.addEventListener("abort", () => no(Object.assign(new Error("a"), { name: "AbortError" }))))));
    const { fetchReportAi } = await load();
    expect(await fetchReportAi(result as never, 20)).toEqual({ status: "failed", error: "응답이 늦어 기다리지 않음" });
  });
});
