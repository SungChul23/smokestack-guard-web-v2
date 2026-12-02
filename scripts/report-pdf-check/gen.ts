// 제품 코드(reportPdf.ts)로 검증용 HTML을 만든다. 실행 방법은 같은 폴더의 README.md
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { reportHtml } from "../../src/agent/reportPdf";

const [, , OUT, FONTS] = process.argv;
mkdirSync(OUT, { recursive: true });
const fontCss = ([[400, "Regular"], [700, "Bold"]] as const)
  .map(([w, n]) => `@font-face { font-family:'Pretendard'; font-weight:${w}; font-style:normal; font-display:block; src:url('${pathToFileURL(join(FONTS, `Pretendard-${n}.woff2`)).href}') format('woff2'); }`)
  .join("\n");

let seed = 7;
const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
const t = (k: number) => `2026-11-11T${String(Math.floor(k / 2)).padStart(2, "0")}:${k % 2 ? "30" : "00"}`;
const LONG = ["(주)한국남부발전 삼척빛드림본부 그린에너지 제2발전소", "현대오일뱅크(주) 대산공장 중질유분해시설", "금호석유화학(주)여수고무제1공장", "S-OIL 온산공장"];

function stack(k: number, longName: boolean) {
  const name = longName ? LONG[k % LONG.length] + (k >= LONG.length ? ` ${k}` : "") : `사업장${k}`;
  const row: Record<string, unknown> = { subject: `${name} 굴뚝 ${1 + (k % 3)}`, stack_key: `S${k}|1`, site_name: name, stack_code: String(1 + (k % 3)) };
  const items: Record<string, unknown[]> = {};
  for (const [i, lim] of [["nox", 50], ["sox", 100]] as const) {
    const base = lim * (0.4 + 0.5 * rnd());
    const pts = Array.from({ length: 48 }, (_, s) => {
      const empty = (s >= 4 && s < 10 && k % 2 === 0) || (s >= 30 && s < 33) || (s === 40 && k % 3 === 0);
      const v = empty ? null : Math.max(0, base * (0.7 + 0.6 * rnd()) + (s >= 24 && s < 30 && k % 3 === 0 ? lim * 0.6 : 0));
      return { t: t(s), value: v, ratio_pct: null, status: 0 };
    });
    items[i] = pts;
    const vals = pts.filter((p) => p.value !== null).map((p) => p.value as number);
    const max = Math.max(...vals);
    const maxAt = pts.find((p) => p.value === max)!.t;
    Object.assign(row, {
      [`${i}_max`]: max, [`${i}_mean`]: vals.reduce((a, b) => a + b, 0) / vals.length, [`${i}_limit`]: lim,
      [`${i}_exceed`]: vals.filter((v) => v >= lim).length, [`${i}_n_near`]: vals.filter((v) => v >= lim * 0.9 && v < lim).length,
      [`${i}_n_ok`]: vals.length, [`${i}_n_rows`]: 48, [`${i}_max_at`]: maxAt,
      [`${i}_gap_max`]: k % 2 === 0 ? 6 : 3, [`${i}_gap_from`]: k % 2 === 0 ? t(4) : t(30), [`${i}_gap_to`]: k % 2 === 0 ? t(10) : t(33), [`${i}_gap_count`]: k % 3 === 0 ? 3 : 2,
    });
  }
  return { row, series: { stack_key: row.stack_key, subject: row.subject, items } };
}

function result(n: number, longName: boolean) {
  const ss = Array.from({ length: n }, (_, k) => stack(k, longName));
  const rows = ss.map((s) => s.row);
  const ex = rows.filter((r) => (r.nox_exceed as number) + (r.sox_exceed as number) > 0);
  const kpi = { exceed_stacks: ex.length, exceed_slots: ex.length * 6, near_stacks: 2, near_slots: 5, top_pct: 131.4, top_subject: rows[0].subject, top_item: "NOx", top_at: "2026-11-11T12:30", missing: 30, slots: 48 * n, rate: 96.8 };
  return {
    tool: "period_report", status: "ok", title: "전국 운영 요약 리포트", columns: [], rows, notices: [],
    meta: { as_of: "2026-11-12T11:30", period_label: "2026-11-11 하루", start: "2026-11-11T00:00", end: "2026-11-12T00:00" },
    summary: {
      expected_slots: 48, chart: { granularity: "slot" }, series: ss.map((s) => s.series),
      sections: {
        overview: { target: n === 1 ? String(rows[0].subject) : "전국", single: n === 1, n_stacks: n, in_progress: false },
        kpi: { now: kpi, prev: { ...kpi, exceed_stacks: 0, exceed_slots: 0, top_pct: 88.2, rate: 99.1, missing: 4 } },
        change: { cols: ["11/11(수)", "11/10(화)"], items: { nox: { max_now: 65.7, max_prev: 44.1 }, sox: { max_now: 81.2, max_prev: 80.0 } } },
      },
    },
  } as unknown as Parameters<typeof reportHtml>[0];
}

const SENT = "질소산화물 최고치는 낮 시간대 부하가 늘 때 함께 올랐고 일부 굴뚝은 같은 시각에 수신이 끊겨 판단 근거가 줄었습니다. ";
function ai(kind: string, keys: string[]) {
  if (kind === "off") return undefined;
  if (kind === "failed") return { status: "failed", error: "모델 응답 시간 초과" };
  const fc = (ks: string[], garbage = false) =>
    Object.fromEntries(ks.map((k, i) => [k, garbage
      ? { prob: 1.7, peak_pct: -5, window: "x".repeat(60), reason: "근거\u0007".repeat(250) }
      : { prob: [0.82, 0.55, 0.31, 0.12][i % 4], peak_pct: 104 + i, window: "13:00~16:00", reason: SENT.repeat(3) }]));
  const base = { status: "ok", model: "tms-forecast v0.3 (시험)", generated_at: "2026-11-12T11:40", basis_at: "2026-11-12T11:30", target: "" };
  if (kind === "max") return { ...base, summary: SENT.repeat(14), forecasts: fc(keys) };
  if (kind === "stale_partial") return { ...base, basis_at: "2026-11-12T05:30", summary: SENT.repeat(4), forecasts: fc(keys.slice(0, Math.ceil(keys.length / 2))) };
  if (kind === "garbage") return { ...base, summary: "## 제목\n- **굵게** " + "끝없이긴단어".repeat(80), forecasts: fc(keys, true) };
  return undefined;
}

const lines: string[] = [];
for (const n of [1, 2, 3, 4, 7, 10]) {
  for (const kind of ["off", "max", "failed", "stale_partial", "garbage"]) {
    for (const longName of kind === "max" ? [false, true] : [false]) {
      const r = result(n, longName);
      const keys = (r.rows as Array<Record<string, unknown>>).map((x) => String(x.stack_key));
      const { html, bodyPages } = reportHtml(r, { now: new Date(2026, 10, 12, 11, 45), fontCss, ai: ai(kind, keys) });
      const name = `n${String(n).padStart(2, "0")}_${kind}${longName ? "_long" : ""}`;
      const cut = html.indexOf('<section class="rep pb"><header class="mast appx"');
      const body = cut > 0 ? html.slice(0, cut) + "</body></html>" : html;
      writeFileSync(join(OUT, `${name}.html`), html);
      writeFileSync(join(OUT, `${name}.body.html`), body);
      lines.push(`${name}\t${bodyPages}\t${cut > 0 ? 1 : 0}`);
    }
  }
}
writeFileSync(join(OUT, "cases.tsv"), lines.join("\n") + "\n");
console.log(`${lines.length}조합 HTML 생성`);
