import { describe, expect, it } from "vitest";
import type { ToolResultView } from "./cards/ToolTable";
import { fPct, fRate, reportHtml, stackView } from "./reportPdf";

// 서버 행 모양(숨은 칸 포함). 값은 tests/conftest 합성 자료와 같은 꼴이다.
function row(name: string, code: number, o: Partial<Record<string, unknown>> = {}): Record<string, unknown> {
  const base: Record<string, unknown> = { subject: `${name} 굴뚝 ${code}`, stack_key: `${name}|${code}`, site_name: name, stack_code: String(code) };
  for (const i of ["nox", "sox"]) {
    Object.assign(base, {
      [`${i}_max`]: 20, [`${i}_mean`]: 15, [`${i}_limit`]: i === "nox" ? 50 : 100, [`${i}_exceed`]: 0, [`${i}_n_near`]: 0, [`${i}_n_ok`]: 48, [`${i}_n_rows`]: 48,
      [`${i}_max_at`]: "2026-11-11T00:00", [`${i}_gap_max`]: 0, [`${i}_gap_from`]: null, [`${i}_gap_to`]: null, [`${i}_gap_count`]: 0,
    });
  }
  return { ...base, ...o };
}
const EMPTY = { nox_max: null, nox_mean: null, nox_limit: null, nox_n_ok: 0, nox_n_rows: 0, nox_max_at: null, sox_max: null, sox_mean: null, sox_limit: null, sox_n_ok: 0, sox_n_rows: 0, sox_max_at: null };
const KPI = { exceed_stacks: 1, exceed_slots: 2, near_stacks: 0, near_slots: 0, top_pct: 120, top_subject: "가나에너지(주) 굴뚝 1", top_item: "NOx", top_at: "2026-11-11T12:30", missing: 5, slots: 96, rate: 94.79 };

function result(rows: Record<string, unknown>[], extra: Record<string, unknown> = {}, meta: Partial<ToolResultView["meta"]> = {}): ToolResultView {
  return {
    tool: "period_report", status: "ok", title: "전국 운영 요약 리포트", columns: [], rows, notices: [],
    meta: { as_of: "2026-11-12T11:30", period_label: "2026-11-11 하루", start: "2026-11-11T00:00", end: "2026-11-12T00:00", ...meta },
    summary: {
      expected_slots: 48, chart: { granularity: "slot" },
      sections: {
        overview: { target: "전국", single: false, n_stacks: rows.length, in_progress: false },
        kpi: { now: KPI, prev: { ...KPI, exceed_stacks: 0, exceed_slots: 0, top_pct: 80, rate: 100, missing: 0 } },
        change: { cols: ["11/11(수)", "11/10(화)"], items: { nox: { max_now: 60, max_prev: 40 }, sox: { max_now: 5, max_prev: 5 } } },
      },
      ...extra,
    },
  };
}
const hot = row("가나에너지(주)", 1, { nox_max: 60, nox_exceed: 2, nox_max_at: "2026-11-11T12:30", nox_n_ok: 43, nox_gap_max: 3, nox_gap_from: "2026-11-11T02:30", nox_gap_to: "2026-11-11T04:00", nox_gap_count: 2 });

describe("숫자 표시", () => {
  it("기준 대비·수신률은 내림한다(99.6%가 100%로 보이지 않게)", () => {
    expect(fPct(99.96)).toBe("99%");
    expect(fRate(99.96)).toBe("99.9%");
    expect(fPct(null)).toBe("—");
  });

  it("자료 행이 없는 굴뚝은 0이 아니라 값 없음(공백)으로 본다", () => {
    const v = stackView(row("사아정유", 1, EMPTY), 48);
    expect([v.noRows, v.rate, v.missing, v.top, v.flags]).toEqual([true, null, null, null, ["공백"]]);
  });
});

describe("인쇄 문서(개선안)", () => {
  it("머리(분류·대상·요일 붙은 날짜)·판정 띠·KPI 4칸·직전 기간 열 이름·쪽 번호를 넣는다", () => {
    const { html, bodyPages } = reportHtml(result([hot, row("나다화학", 1)]), { now: new Date(2026, 11, 1, 9, 5) });
    expect(html).toContain('<div class="eyebrow">굴뚝 TMS · 일일 운영 요약 · 전국</div><h1>전국</h1>');
    expect(html).toContain("<b>2026-11-11(수)</b><span>00:00 ~ 24:00 · 30분 칸 48개</span>");
    expect(html).toContain("생성 <b>2026-12-01 09:05</b>");
    expect(html).toContain("허용기준 <b>NOx 50 · SOx 100 ppm</b>");
    expect(html).toContain('<span class="pill">기준 초과 있음</span>');
    expect(html.match(/<div class="k /g)).toHaveLength(4);
    expect(html).toContain("<th class=\"n\">11/11(수)</th><th class=\"n\">11/10(화)</th>");
    expect(html).toContain("counter(page)");
    expect(html).toContain("02:30 ~ 04:00 <small>외 1구간</small>");
    expect(bodyPages).toBe(1); // 굴뚝 1~3곳은 1장
  });

  it("AI 판정은 지어내지 않고 준비 중으로만 쓴다", () => {
    const { html } = reportHtml(result([hot]));
    expect(html).toContain("AI 판정(정상·주의·경고 등)과 근거는 준비 중입니다.");
    for (const fake of ["경고 후보", "판단 보류", "가상 판정"]) expect(html).not.toContain(fake);
  });

  it("허용기준이 굴뚝마다 다르면 '굴뚝별 상이'", () => {
    const { html } = reportHtml(result([hot, row("나다화학", 1, { nox_limit: 70 })]));
    expect(html).toContain("허용기준 <b>NOx 굴뚝별 상이 · SOx 100 ppm</b>");
  });

  it("자료 행이 없는 굴뚝은 0%가 아니라 —, 이름은 이스케이프한다", () => {
    const { html } = reportHtml(result([hot, row("<script>x</script>", 1, EMPTY)]));
    expect(html).not.toContain("<script>x</script>");
    expect(html).toContain("&lt;script&gt;x&lt;/script&gt;");
    expect(html).toContain('<span class="chip gray">자료 없음</span>');
    expect(html).toContain('<td class="n pv na">—</td>');
    expect(html).not.toContain(">0%<");
  });

  it("쪽 규칙: 4~10곳은 2장(2장째 그래프), 10곳을 넘으면 상세 10곳 + 부록", () => {
    const four = reportHtml(result(Array.from({ length: 4 }, (_, k) => row(`사업장${k}`, 1))));
    expect(four.bodyPages).toBe(2);
    const many = reportHtml(result(Array.from({ length: 12 }, (_, k) => row(`사업장${k}`, 1))));
    expect(many.bodyPages).toBe(2);
    expect(many.html).toContain("부록 — 상세");
    expect(many.html.match(/<tr style="height:/g)).toHaveLength(10);
    expect(many.html).toContain("상위 10곳(전체 12곳은 부록 D와 CSV)");
  });

  it("굴뚝 하나는 물질별 그래프 2개와 구간별 최고값 표(1장)", () => {
    const one = result([hot], {}, {});
    (one.summary.sections as { overview: Record<string, unknown> }).overview.single = true;
    one.summary.series = [{ stack_key: hot.stack_key, subject: hot.subject, items: Object.fromEntries(["nox", "sox"].map((i) => [i, Array.from({ length: 48 }, (_, k) => ({ t: `2026-11-11T${String(Math.floor(k / 2)).padStart(2, "0")}:${k % 2 ? "30" : "00"}`, value: k === 25 ? 60 : k >= 5 && k < 8 ? null : 20, ratio_pct: null, status: 0 }))])) }];
    const { html, bodyPages } = reportHtml(one);
    expect(bodyPages).toBe(1);
    expect(html).toContain("단일 굴뚝");
    expect(html.match(/<svg viewBox="0 0 680 124"/g)).toHaveLength(2);
    expect(html).toContain("<h3>구간별 최고값</h3>");
    expect(html).toContain('fill="url(#hatch)"'); // 값 없는 구간은 빗금
    expect(html).toContain('class="pk bad">120%</text>');
  });

  it("글꼴은 Pretendard를 먼저 쓴다", () => {
    expect(reportHtml(result([hot])).html).toContain("font-family:'Pretendard'");
  });

  it("여러 날은 날짜별 점 그래프와 날짜 범위 머리", () => {
    const pts = Array.from({ length: 7 }, (_, k) => ({ t: `2026-11-${String(5 + k).padStart(2, "0")}T00:00`, max_pct: k < 5 ? null : 120, exceed: k === 6 ? 2 : 0, ok: k < 5 ? 0 : 43, expected: 48 }));
    const r = result([hot], { chart: { granularity: "day", stacks: [{ stack_key: hot.stack_key, subject: hot.subject, items: { nox: pts, sox: pts } }] }, series_omitted: true, expected_slots: 336 },
      { start: "2026-11-05T00:00", end: "2026-11-12T00:00", period_label: "2026-11-05 ~ 2026-11-11 최근 7일" });
    const { html } = reportHtml(r);
    expect(html).toContain("<b>2026-11-05(목) ~ 11-11(수)</b><span>7일 · 그래프 날짜별</span>");
    expect(html).toContain("기간 운영 요약");
    expect(html).toContain(">11/05</text>");
    expect(html).toContain("날짜별 추이(그날 최고)");
  });
});

describe("AI 요약·예측 자리(개선안 2차)", () => {
  const many = (n: number) => Array.from({ length: n }, (_, k) => row(`사업장${k}`, 1));
  const okAi = (keys: string[], extra: Record<string, unknown> = {}) => ({
    status: "ok", summary: "오늘 초과는 한 곳이었습니다. 내일 오후 질소산화물이 높아질 수 있습니다.", model: "시험 모델 v1",
    generated_at: "2026-11-12T11:40", basis_at: "2026-11-12T11:30", target: "",
    forecasts: Object.fromEntries(keys.map((k, i) => [k, { prob: [0.76, 0.42, 0.1][i % 3], peak_pct: 112, window: "13:00~16:00", reason: "어제 같은 시각 최고치" }])),
    ...extra,
  });

  it("연결 전에는 한 줄 '준비 중'만 두고 높이 공식은 그대로다(쪽 나눔 영향 없음)", () => {
    const { html } = reportHtml(result(many(4)));
    expect(html).toContain('<div class="ai off"><span class="ai-tag">AI</span> AI 요약·예측은 준비 중입니다.');
    expect(html).toContain('<tr style="height:40px">'); // 330/4 → 40(상한)
    expect(html).not.toContain("E. AI 요약·예측");
    expect(html).toContain("모든 숫자와 문장은 측정 자료에서 코드로 만들었습니다.");
  });

  it("실패면 사유와 함께 한 줄로 알리고 숫자는 그대로 낸다", () => {
    const { html } = reportHtml(result(many(4)), { ai: { status: "failed", error: "시간 초과" } });
    expect(html).toContain("AI 요약·예측을 만들지 못했습니다(시간 초과)");
    expect(html).toContain("숫자·표·그래프는 측정 자료에서 정상적으로 만들었습니다.");
  });

  it("내용이 들어오면 AI 상자·위험 등급 개수·그래프 행 예측·부록 E, 같은 쪽 수를 지키려고 높이를 줄인다", () => {
    const rows = many(4);
    const { html, bodyPages } = reportHtml(result(rows), { ai: okAi(rows.map((r) => String(r.stack_key))) });
    expect(bodyPages).toBe(2);
    expect(html).toContain('<span class="ai-tag">AI 요약</span>');
    expect(html).toContain("AI가 쓴 해석입니다. 숫자는 표·그래프가 기준입니다.");
    expect(html).toContain('<span class="chip bad">높음</span>76%');
    expect(html.match(/<div class="rs fc">AI 예측/g)).toHaveLength(4);
    expect(html).toContain("E. AI 요약·예측 (전문)");
    expect(html).toContain('<tr style="height:40px">'); // 280/4 = 70 → 상한 40(4곳은 그대로)
    expect(html).toContain('class="rc wide"');
    expect(html).toContain('숫자·표·그래프는 코드가 만들고 "AI" 표시 글만 AI가 씀.'); // AI가 켜지면 '기준과 한계'는 2장째 아래 압축판
    const ten = many(10);
    expect(reportHtml(result(ten), { ai: okAi(ten.map((r) => String(r.stack_key))) }).html).toContain('<tr style="height:28px">'); // 280/10
    expect(reportHtml(result(ten)).html).toContain('<tr style="height:33px">'); // 330/10
  });

  it("위험 등급은 코드가 확률로 정하고, 예측이 없는 굴뚝·오래된 자료를 표시한다", () => {
    const rows = many(4);
    const ai = okAi([String(rows[0].stack_key)], { basis_at: "2026-11-12T05:30" });
    const { html } = reportHtml(result(rows), { ai });
    expect(html).toContain("오래된 자료(~11-12 05:30)");
    expect(html).toContain('<span class="muted">예측 없음 3</span>');
    expect(html.match(/<div class="rs fc">AI 예측 없음<\/div>/g)).toHaveLength(3);
  });

  it("AI 글도 이스케이프하고 마크다운·제어 문자를 지운다", () => {
    const rows = many(2);
    const ai = okAi([], { summary: "## 제목\n- **<script>위험</script>** 굴뚝\u0007 있음" });
    const { html } = reportHtml(result(rows), { ai });
    expect(html).not.toContain("<script>위험");
    expect(html).toContain("&lt;script&gt;위험&lt;/script&gt; 굴뚝 있음.");
    expect(html).not.toContain("## 제목");
  });
});

describe("AI 입력 정리(normalizeAi)", () => {
  it("범위 밖 숫자는 자르고, 모르는 상태·빈 응답은 실패로 바꾼다", async () => {
    const { normalizeAi, riskOf, cutText } = await import("./reportAi");
    const a = normalizeAi({ status: "ok", summary: "요약", forecasts: { k: { prob: 1.7, peak_pct: -5, window: "x".repeat(60), reason: "r" } } });
    expect(a.forecasts.k.prob).toBe(1);
    expect(a.forecasts.k.peak_pct).toBe(0);
    expect(a.forecasts.k.window.length).toBeLessThanOrEqual(24);
    expect(normalizeAi({ status: "weird" }).status).toBe("failed");
    expect(normalizeAi({ status: "ok" })).toMatchObject({ status: "failed", error: "빈 응답" });
    expect(normalizeAi(null).status).toBe("off");
    expect([0.6, 0.3, 0.29].map((p) => riskOf({ prob: p, peak_pct: null, window: "", reason: "" }))).toEqual(["높음", "보통", "낮음"]);
    expect(riskOf({ prob: null, peak_pct: null, window: "", reason: "" })).toBe("판단 불가");
    expect(cutText("가나다. 라마바사아자차카.", 8)).toEqual(["가나다.", true]);
  });
});
