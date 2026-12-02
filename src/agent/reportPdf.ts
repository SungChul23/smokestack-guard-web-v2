// 운영 요약 리포트 인쇄 문서(spec 322, 결정 2026-12-01: PDF·CSV 개선안 채택). 개선안 렌더러(report_render.py)의 HTML·CSS를 옮겼다.
// - 숫자는 서버가 계산한 값만 쓴다(굴뚝 행의 숨은 칸, summary.sections.kpi·change, series·chart). 문장도 그 값으로 코드가 만든다.
// - 기준 대비(%)·수신률은 내림 표시(99.6% → 99%). 값이 없으면 0이 아니라 "—".
// - AI 판정은 아직 연결되지 않았으므로 "준비 중"만 쓴다(가짜 판정을 만들지 않는다, FR-8).
// - AI 요약·예측 자리(개선안 2차): 1장째 AI 상자 + 그래프 행 예측 한 줄 + 부록 E. 결과는 summary.ai(없으면 "준비 중" 한 줄, 쪽 나눔 영향 없음).
//   AI 글은 "AI" 표시 상자 안에만 쓰고, 위험 등급은 코드가 확률로 정한다(reportAi.ts). 내용이 들어오면 같은 쪽 수를 지키도록 높이 공식이 바뀐다.
// - 쪽 규칙: 굴뚝 1~3곳은 1장, 4~10곳은 2장(2장째는 그래프), 상세는 10곳까지이고 나머지와 본문 상한을 넘은 내용은 부록.
// - 글꼴: Pretendard 파일을 번들해 고정한다(PC마다 쪽 나눔이 같게). @font-face는 reportExport.ts가 넣는다.
import type { ToolResultView } from "./cards/ToolTable";
import { AI_OFF, cutText, normalizeAi, riskOf, type AiResult, type Forecast } from "./reportAi";

type Row = Record<string, unknown>;
const ITEMS = ["nox", "sox"] as const;
type ItemKey = (typeof ITEMS)[number];
const LABEL: Record<ItemKey, string> = { nox: "NOx", sox: "SOx" };
const WEEK = "일월화수목금토"; // Date.getDay() 순서
const GAP_FLAG_SLOTS = 6; // 연속 3시간 이상 비면 '공백'
const DETAIL_CAP = 10;
const BODY_CAP = { prev: [5, 3], gaps: [3, 2] } as const; // [2장 틀, 1장 틀]
export const APPX_MARK = "부록 — 상세";
const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/;
const SLOT_MS = 30 * 60 * 1000;

// ── 글자·숫자 ─────────────────────────────────────────────────
export const esc = (s: unknown) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c] as string);
const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);
export const floorTo = (x: number, d: number) => Math.floor(x * 10 ** d + 1e-9) / 10 ** d;
export const fPct = (p: number | null) => (p === null ? "—" : `${floorTo(p, 0).toFixed(0)}%`);
export const fRate = (r: number | null) => (r === null ? "—" : `${floorTo(r, 1).toFixed(1)}%`);
const fHours = (slots: number) => `${(slots * 0.5) % 1 ? (slots * 0.5).toFixed(1) : (slots * 0.5).toFixed(0)}시간`;
const fPpm = (v: number | null) => (v === null ? "—" : v.toLocaleString("en-US", { minimumFractionDigits: 1, maximumFractionDigits: 1 }));
const tone = (p: number | null) => (p === null ? "na" : p >= 100 ? "bad" : p >= 90 ? "warn" : "ok");
const p2 = (n: number) => String(n).padStart(2, "0");

export function parseTime(s: unknown): Date | null {
  if (typeof s !== "string" || !ISO.test(s)) return null;
  return new Date(+s.slice(0, 4), +s.slice(5, 7) - 1, +s.slice(8, 10), +s.slice(11, 13), +s.slice(14, 16));
}
const hm = (d: Date) => `${p2(d.getHours())}:${p2(d.getMinutes())}`;
const ymd = (d: Date) => `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}`;
const mdDash = (d: Date) => `${p2(d.getMonth() + 1)}-${p2(d.getDate())}`;
const mdSlash = (d: Date) => `${p2(d.getMonth() + 1)}/${p2(d.getDate())}`;
const wd = (d: Date) => WEEK[d.getDay()];
const isMidnight = (d: Date) => d.getHours() === 0 && d.getMinutes() === 0;

// ── 기간 ──────────────────────────────────────────────────────
interface Span {
  start: Date;
  end: Date;
  oneDay: boolean;
  midnight: boolean;
  slots: number;
  unit: "slot" | "day" | "week";
}

function spanOf(r: ToolResultView): Span {
  const start = parseTime(r.meta.start) ?? new Date();
  const end = parseTime(r.meta.end) ?? new Date(start.getTime() + 48 * SLOT_MS);
  const midnight = isMidnight(start) && isMidnight(end);
  const slots = Math.round((end.getTime() - start.getTime()) / SLOT_MS);
  const days = Math.round((end.getTime() - start.getTime()) / 86_400_000);
  const g = (r.summary.chart as { granularity?: string } | undefined)?.granularity;
  const unit = g === "day" || g === "week" || g === "slot" ? g : slots <= 144 ? "slot" : days <= 31 ? "day" : "week";
  return { start, end, oneDay: midnight && slots === 48, midnight, slots, unit };
}

/** 굴뚝 안의 시각 표시: 하루면 "12:30", 여러 날이면 "11-11 12:30" */
const tl = (sp: Span, d: Date | null) => (d === null ? "" : sp.oneDay ? hm(d) : `${mdDash(d)} ${hm(d)}`);
function spanText(sp: Span, a: Date | null, b: Date | null): string {
  if (!a || !b) return "";
  if (sp.oneDay) return `${hm(a)} ~ ${isMidnight(b) && b > a && b.getDate() !== a.getDate() ? "24:00" : hm(b)}`;
  return `${mdDash(a)} ${hm(a)} ~ ${mdDash(b)} ${hm(b)}`;
}

// ── 굴뚝 한 줄 → 요약(서버 report_pdfdata.stack_view와 같은 정의) ─────
interface Item {
  max: number | null;
  mean: number | null;
  limit: number | null;
  exceed: number;
  near: number;
  nOk: number;
  nRows: number;
  maxAt: Date | null;
  gapMax: number;
  gapFrom: Date | null;
  gapTo: Date | null;
  gapCount: number;
  pct: number | null;
}
export interface StackView {
  key: string;
  name: string;
  site: string;
  stack: string;
  items: Record<ItemKey, Item>;
  worst: ItemKey | null;
  top: number | null;
  exceed: number;
  near: number;
  missing: number | null;
  rate: number | null;
  gap: number;
  gapFrom: Date | null;
  gapTo: Date | null;
  gapCount: number;
  noRows: boolean;
  flags: string[];
}

export function stackView(row: Row, expected: number): StackView {
  const items = {} as Record<ItemKey, Item>;
  for (const i of ITEMS) {
    const max = num(row[`${i}_max`]);
    const limit = num(row[`${i}_limit`]);
    items[i] = {
      max, limit, mean: num(row[`${i}_mean`]), exceed: num(row[`${i}_exceed`]) ?? 0, near: num(row[`${i}_n_near`]) ?? 0,
      nOk: num(row[`${i}_n_ok`]) ?? 0, nRows: num(row[`${i}_n_rows`]) ?? 0, maxAt: parseTime(row[`${i}_max_at`]),
      gapMax: num(row[`${i}_gap_max`]) ?? 0, gapFrom: parseTime(row[`${i}_gap_from`]), gapTo: parseTime(row[`${i}_gap_to`]), gapCount: num(row[`${i}_gap_count`]) ?? 0,
      pct: max !== null && limit ? (100 * max) / limit : null,
    };
  }
  const present = ITEMS.filter((i) => items[i].nRows > 0);
  const worstKey = ITEMS.reduce((a, b) => ((items[b].pct ?? -1) > (items[a].pct ?? -1) ? b : a));
  const worst = items[worstKey].pct === null ? null : worstKey;
  const exceed = ITEMS.reduce((s, i) => s + items[i].exceed, 0);
  const near = ITEMS.reduce((s, i) => s + items[i].near, 0);
  const missing = present.length ? Math.max(...present.map((i) => expected - items[i].nOk)) : null;
  const gi = ITEMS.reduce((a, b) => (items[b].gapMax > items[a].gapMax ? b : a));
  const gap = items[gi].gapMax;
  const flags = [["초과", exceed > 0], ["근접", near > 0], ["공백", gap >= GAP_FLAG_SLOTS || !present.length]].filter(([, on]) => on).map(([x]) => x as string);
  const subject = String(row.subject ?? "");
  const site = typeof row.site_name === "string" && row.site_name ? row.site_name : subject.split(" 굴뚝 ")[0];
  const stack = row.stack_code !== undefined && row.stack_code !== null ? String(row.stack_code) : (subject.split(" 굴뚝 ")[1] ?? "");
  return {
    key: String(row.stack_key ?? subject), name: subject, site, stack, items, worst, top: worst ? items[worst].pct : null, exceed, near, missing,
    rate: missing === null || !expected ? null : (100 * (expected - missing)) / expected,
    gap, gapFrom: gap ? items[gi].gapFrom : null, gapTo: gap ? items[gi].gapTo : null, gapCount: ITEMS.reduce((s, i) => s + items[i].gapCount, 0),
    noRows: !present.length, flags,
  };
}

// ── 조각 ──────────────────────────────────────────────────────
function chips(s: StackView): string {
  const out: string[] = [];
  if (s.flags.includes("초과")) out.push('<span class="chip bad">초과</span>');
  if (s.flags.includes("근접")) out.push('<span class="chip warn">근접</span>');
  if (s.noRows) out.push('<span class="chip gray">자료 없음</span>');
  else if (s.flags.includes("공백")) out.push('<span class="chip gray">공백</span>');
  return out.join("") || '<span class="chip ok">정상</span>';
}

/** 허용기준 대비 막대(0~150%). 100%까지는 회색(90~100%는 호박색), 넘친 부분만 붉게. 값이 없으면 막대 없이 눈금만. */
function bullet(p: number | null): string {
  const scale = 150;
  const t100 = `<span class="t100" style="left:${((100 * 100) / scale).toFixed(1)}%"></span>`;
  if (p === null) return `<div class="bul none">${t100}</div>`;
  const base = Math.min(p, 100);
  const over = Math.max(0, Math.min(p, scale) - 100);
  return `<div class="bul"><i class="b0 ${p >= 90 && p < 100 ? "warn" : ""}" style="width:${((100 * base) / scale).toFixed(1)}%"></i><i class="b1" style="left:${((100 * 100) / scale).toFixed(1)}%;width:${((100 * over) / scale).toFixed(1)}%"></i>${t100}</div>`;
}

function delta(now: number | null, prev: number | null, unit: string, digits = 0, worseUp = true): string {
  if (now === null || prev === null) return '<span class="d flat">—</span>';
  const d = now - prev;
  if (Math.abs(d) < 10 ** -digits / 2) return '<span class="d flat">변화 없음</span>';
  const bad = d > 0 === worseUp;
  return `<span class="d ${bad ? "bad" : "good"}">${d > 0 ? "▲" : "▼"} ${Math.abs(d).toLocaleString("en-US", { minimumFractionDigits: digits, maximumFractionDigits: digits })}${unit}</span>`;
}

function tableHtml(head: string[], rows: string[][], numCols: Set<number>, cls = ""): string {
  const th = head.map((h, i) => `<th class="${numCols.has(i) ? "n" : ""}">${h}</th>`).join("");
  const body = rows.map((r) => `<tr>${r.map((c, i) => `<td class="${numCols.has(i) ? "n" : ""}">${c}</td>`).join("")}</tr>`).join("");
  return `<table class="${cls}"><thead><tr>${th}</tr></thead><tbody>${body}</tbody></table>`;
}

// ── 그래프 ────────────────────────────────────────────────────
interface SlotPoint { t: string; value: number | null; ratio_pct: number | null; status: number | null }
interface BucketPoint { t: string; max_pct: number | null; exceed: number; ok: number; expected: number }
interface SeriesStack<P> { stack_key: string; subject: string; items: Record<string, P[]> }
interface Pt { pct: number | null; exceed: boolean; empty: boolean; label: string; t: Date | null }

function slotPoints(pts: SlotPoint[], limit: number | null): Pt[] {
  return pts.map((p) => {
    const pct = p.value === null ? null : (p.ratio_pct ?? (limit ? (100 * p.value) / limit : null));
    return { pct, exceed: pct !== null && pct >= 100, empty: p.value === null, label: "", t: parseTime(p.t) };
  });
}
function bucketPoints(pts: BucketPoint[]): Pt[] {
  return pts.map((p) => ({ pct: p.max_pct, exceed: p.exceed > 0, empty: p.ok === 0, label: "", t: parseTime(p.t) }));
}

function ticks(sp: Span, pts: Pt[]): Array<[number, string]> {
  const n = pts.length;
  if (!n) return [];
  if (sp.unit === "slot") {
    if (sp.oneDay && n === 48) return [0, 12, 24, 36, 47].map((i) => [i, pts[i].t ? hm(pts[i].t as Date) : ""]);
    // 정시에 맞춘 눈금: 눈금이 6개 이하가 되는 가장 작은 간격(1·2·3·4·6·12·24시간). 자정은 날짜로 쓴다.
    const step = [2, 4, 6, 8, 12, 24, 48].find((k) => Math.ceil(n / k) <= 6) ?? 48;
    const out: Array<[number, string]> = [];
    pts.forEach((p, i) => {
      if (!p.t) return;
      const slotOfDay = p.t.getHours() * 2 + p.t.getMinutes() / 30;
      if (slotOfDay % step === 0) out.push([i, isMidnight(p.t) && !sp.oneDay ? mdSlash(p.t) : hm(p.t)]);
    });
    return out;
  }
  const step = Math.max(1, Math.ceil(n / 8));
  const out: Array<[number, string]> = [];
  for (let i = 0; i < n; i += step) {
    const t = pts[i].t;
    out.push([i, t ? (sp.unit === "week" ? `${mdSlash(t)}~` : mdSlash(t)) : ""]);
  }
  return out;
}

/** 허용기준 대비 % 추이. 세로축 0~150% 고정(굴뚝끼리 같은 눈금), 90~100% 띠, 값 없는 구간은 빗금. */
export function chartSvg(sp: Span, pts: Pt[], W: number, H: number, peakLabel = true): string {
  const l = 34, t = 8, b = 16, r = 8, ymax = 150;
  const n = pts.length;
  const bucket = sp.unit !== "slot";
  const xs = (i: number) => l + ((W - l - r) * (bucket ? i + 0.5 : i)) / Math.max(bucket ? n : n - 1, 1);
  const half = bucket ? (W - l - r) / Math.max(n, 1) / 2 : (W - l - r) / Math.max(n - 1, 1) / 2;
  const ys = (p: number) => t + (H - t - b) * (1 - Math.min(p, ymax) / ymax);
  const out: string[] = [];
  out.push(`<rect x="${l}" y="${ys(100).toFixed(1)}" width="${W - l - r}" height="${(ys(90) - ys(100)).toFixed(1)}" fill="#fbecc8" opacity=".75"/>`);
  for (const p of [0, 50, 100, 150]) {
    if (p !== 100) out.push(`<line x1="${l}" y1="${ys(p).toFixed(1)}" x2="${W - r}" y2="${ys(p).toFixed(1)}" stroke="#edf0f2"/>`);
    if (H >= 90 || p === 0 || p === 100) out.push(`<text x="${l - 5}" y="${(ys(p) + 3).toFixed(1)}" text-anchor="end" class="ax${p === 100 ? " strong" : ""}">${p}${p === 100 ? "%" : ""}</text>`);
  }
  // 값 없는 구간(빗금)
  let i = 0;
  while (i < n) {
    if (!pts[i].empty) { i++; continue; }
    let z = i;
    while (z + 1 < n && pts[z + 1].empty) z++;
    const x0 = Math.max(l, xs(i) - half), x1 = Math.min(W - r, xs(z) + half);
    out.push(`<rect x="${x0.toFixed(1)}" y="${t}" width="${(x1 - x0).toFixed(1)}" height="${H - t - b}" fill="url(#hatch)"/>`);
    if (x1 - x0 > 46) out.push(`<text x="${((x0 + x1) / 2).toFixed(1)}" y="${t + 11}" text-anchor="middle" class="ax gapl">값 없음</text>`);
    i = z + 1;
  }
  out.push(`<line x1="${l}" y1="${ys(100).toFixed(1)}" x2="${W - r}" y2="${ys(100).toFixed(1)}" stroke="#9b2c1f" stroke-width="1" stroke-dasharray="4 3"/>`);
  let seg: Array<[number, number]> = [];
  const flush = () => {
    if (seg.length === 1) out.push(`<circle cx="${xs(seg[0][0]).toFixed(1)}" cy="${ys(seg[0][1]).toFixed(1)}" r="1.8" fill="#2f5d7c"/>`);
    else if (seg.length) out.push(`<polyline points="${seg.map(([k, p]) => `${xs(k).toFixed(1)},${ys(p).toFixed(1)}`).join(" ")}" fill="none" stroke="#2f5d7c" stroke-width="1.5" stroke-linejoin="round"/>`);
    seg = [];
  };
  pts.forEach((p, k) => (p.pct === null ? flush() : seg.push([k, p.pct])));
  flush();
  if (bucket) pts.forEach((p, k) => p.pct !== null && !p.exceed && out.push(`<circle cx="${xs(k).toFixed(1)}" cy="${ys(p.pct).toFixed(1)}" r="1.8" fill="#2f5d7c"/>`));
  pts.forEach((p, k) => p.exceed && p.pct !== null && out.push(`<circle cx="${xs(k).toFixed(1)}" cy="${ys(p.pct).toFixed(1)}" r="2.4" fill="#c0392b" stroke="#fff" stroke-width=".6"/>`));
  // 최고점 표시: 100% 선·눈금 글자와 겹치지 않게 선 위아래로 비켜 쓴다
  const peak = pts.reduce<number>((a, p, k) => (p.pct !== null && (a < 0 || p.pct > (pts[a].pct as number)) ? k : a), -1);
  if (peakLabel && peak >= 0) {
    const pp = pts[peak].pct as number;
    const px = xs(peak);
    const line = ys(100);
    let y = ys(pp) - 5;
    let x = px;
    let anchor = px > W - 40 ? "end" : px < l + 30 ? "start" : "middle";
    if (pp > ymax) {
      // 축 위로 넘친 값: 점 옆에 쓴다(점과 겹치지 않게)
      y = t + 8;
      anchor = px > W - 50 ? "end" : "start";
      x = anchor === "end" ? px - 6 : px + 6;
    } else if (y > line - 2 && y < line + 10) {
      // 글자가 100% 선(과 근접 띠)에 걸치면: 100% 이상은 선 위로, 그 아래는 점 아래(띠 밖)로
      y = pp >= 100 ? line - 3 : Math.max(ys(pp) + 10, ys(90) + 9);
    }
    out.push(`<text x="${x.toFixed(1)}" y="${y.toFixed(1)}" text-anchor="${anchor}" class="pk ${tone(pp)}">${fPct(pp)}</text>`);
  }
  for (const [k, lab] of ticks(sp, pts)) {
    const anc = k === 0 && !bucket ? "start" : k === n - 1 && !bucket ? "end" : "middle";
    out.push(`<text x="${xs(k).toFixed(1)}" y="${H - 3}" text-anchor="${anc}" class="ax">${esc(lab)}</text>`);
  }
  return `<svg viewBox="0 0 ${W} ${H}" width="100%" class="ch">${out.join("")}</svg>`;
}

const SVG_DEFS =
  '<svg class="defs" width="0" height="0" aria-hidden="true"><defs><pattern id="hatch" width="5" height="5" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">' +
  '<rect width="5" height="5" fill="#eef1f3"/><line x1="0" y1="0" x2="0" y2="5" stroke="#b7c0c7" stroke-width="1.6"/></pattern></defs></svg>';

function legend(sp: Span): string {
  const what = sp.unit === "slot" ? (sp.oneDay ? "30분 칸 00:00~23:30" : "30분 칸") : sp.unit === "day" ? "점 = 그날 최고 · 빨간 점 = 초과 칸이 있던 날" : "점 = 그 주 최고(월요일 시작) · 빨간 점 = 초과 칸이 있던 주";
  return (
    '<div class="legend"><span><svg width="22" height="8"><line x1="0" y1="4" x2="22" y2="4" stroke="#2f5d7c" stroke-width="1.8"/></svg>측정값(허용기준 대비 %)</span>' +
    '<span><svg width="22" height="8"><line x1="0" y1="4" x2="22" y2="4" stroke="#9b2c1f" stroke-dasharray="4 3"/></svg>허용기준 100%</span>' +
    `<span><svg width="10" height="10"><circle cx="5" cy="5" r="3" fill="#c0392b"/></svg>${sp.unit === "slot" ? "초과 칸" : "초과 있음"}</span>` +
    '<span><svg width="16" height="10"><rect width="16" height="10" fill="#fbecc8"/></svg>근접 90~100%</span>' +
    '<span><svg width="16" height="10"><rect width="16" height="10" fill="url(#hatch)"/></svg>값 없음</span>' +
    `<span class="muted">세로축 0~150% 고정 · ${what}</span></div>`
  );
}

/** 굴뚝·물질의 그래프 점. 30분 칸이면 summary.series, 날짜·주별이면 summary.chart.stacks. 없으면 null. */
function pointsFor(r: ToolResultView, sp: Span, key: string, item: ItemKey, limit: number | null): Pt[] | null {
  if (sp.unit === "slot") {
    const s = (r.summary.series as SeriesStack<SlotPoint>[] | undefined)?.find((x) => x.stack_key === key);
    return s?.items?.[item] ? slotPoints(s.items[item], limit) : null;
  }
  const s = ((r.summary.chart as { stacks?: SeriesStack<BucketPoint>[] } | undefined)?.stacks ?? []).find((x) => x.stack_key === key);
  return s?.items?.[item] ? bucketPoints(s.items[item]) : null;
}

const NO_CHART = '<div class="empty">그래프 자료가 없습니다.</div>';

// ── 본문 ──────────────────────────────────────────────────────
interface Kpi { exceed_stacks: number; exceed_slots: number; near_stacks: number; near_slots: number; top_pct: number | null; top_subject: string | null; top_item: string | null; top_at: string | null; missing: number; slots: number; rate: number | null }
interface Ctx {
  r: ToolResultView;
  sp: Span;
  views: StackView[];
  detail: StackView[];
  single: boolean;
  onePage: boolean;
  nAll: number;
  now: Kpi;
  prev: Kpi | null;
  cols: [string, string];
  change: Record<ItemKey, { max_now: number | null; max_prev: number | null }>;
  ai: AiResult;
  /** AI 상자가 크게 열렸나(status ok). 열리면 같은 쪽 수를 지키려고 표·그래프 높이를 줄인다 */
  aiOn: boolean;
  asOf: Date | null;
}

function limitsText(views: StackView[]): string {
  const parts = ITEMS.map((i) => {
    const set = new Set(views.map((v) => v.items[i].limit).filter((x): x is number => x !== null));
    return [i, set.size === 0 ? "—" : set.size === 1 ? `${[...set][0]}` : "굴뚝별 상이"] as const;
  });
  if (parts.every(([, t]) => t === "굴뚝별 상이")) return "굴뚝별 상이";
  return `${parts.map(([i, t]) => `${LABEL[i]} ${t}`).join(" · ")}${parts.some(([, t]) => /^\d/.test(t)) ? " ppm" : ""}`;
}

function header(c: Ctx, made: string): string {
  const { r, sp } = c;
  const o = (r.summary.sections as { overview?: Record<string, unknown> } | undefined)?.overview ?? {};
  const target = String(o.target ?? r.title.replace(/ 운영 요약 리포트$/, ""));
  const sites = new Set(c.views.map((v) => v.site)).size;
  const kind = c.single ? "단일 굴뚝" : target.startsWith("전국") ? "전국" : sites === 1 ? "사업장" : "여러 사업장";
  const what = sp.oneDay ? "일일 운영 요약" : "기간 운영 요약";
  const lastDay = new Date(sp.end.getTime() - 86_400_000);
  const big = sp.oneDay
    ? `${ymd(sp.start)}(${wd(sp.start)})`
    : sp.midnight
      ? `${ymd(sp.start)}(${wd(sp.start)}) ~ ${mdDash(lastDay)}(${wd(lastDay)})`
      : `${ymd(sp.start)}(${wd(sp.start)}) ${hm(sp.start)} ~ ${mdDash(sp.end)}(${wd(sp.end)}) ${hm(sp.end)}`;
  const unitText = sp.unit === "slot" ? "그래프 30분 칸" : sp.unit === "day" ? "그래프 날짜별" : "그래프 주별";
  const small = sp.oneDay ? `00:00 ~ 24:00 · 30분 칸 ${sp.slots}개` : sp.midnight ? `${Math.round(sp.slots / 48)}일 · ${unitText}` : `30분 칸 ${sp.slots}개`;
  const asOf = parseTime(r.meta.as_of);
  const prog = o.in_progress ? "<span><b>진행 중</b>(기준 시각까지 집계)</span>" : "";
  return (
    `<header class="mast"><div><div class="eyebrow">굴뚝 TMS · ${what} · ${esc(kind)}</div><h1>${esc(target)}</h1></div>` +
    `<div class="date"><b>${esc(big)}</b><span>${esc(small)}</span></div></header>` +
    `<div class="metaline"><span>자료 기준 시각 <b>${asOf ? `${ymd(asOf)} ${hm(asOf)}` : "—"}</b></span><span>생성 <b>${esc(made)}</b></span>` +
    `<span>자료 지연 <b>최소 약 70분</b></span><span>허용기준 <b>${esc(limitsText(c.views))}</b></span>${prog}</div>`
  );
}

function verdict(c: Ctx): string {
  const k = c.now;
  const topAt = parseTime(k.top_at);
  const where = k.top_pct === null ? "" : `${c.single ? "" : `<b>${esc(k.top_subject)}</b> `}${esc(k.top_item)} ${fPct(k.top_pct)}(${tl(c.sp, topAt)})`;
  let lead: [string, string];
  let body: string;
  if (c.single) {
    const s = c.views[0];
    lead = s.noRows ? ["gray", "자료 없음"] : s.exceed ? ["bad", "기준 초과"] : s.near ? ["warn", "기준 근접"] : ["ok", "이상 없음"];
    body = s.noRows
      ? "이 기간에 들어온 측정 자료가 없습니다."
      : `${s.exceed ? `기준 초과 <b>${fHours(s.exceed)}</b>(${s.exceed}칸)` : "기준 초과 없음"}${where ? `, 최고 ${where}` : ""}, 수신률 <b>${fRate(s.rate)}</b>.`;
  } else {
    lead = k.exceed_stacks ? ["bad", "기준 초과 있음"] : k.near_stacks ? ["warn", "근접 있음"] : k.top_pct === null ? ["gray", "자료 없음"] : ["ok", "이상 없음"];
    body =
      (k.exceed_stacks ? `굴뚝 ${c.nAll}개 중 <b>${k.exceed_stacks}개</b>에서 기준 초과(합계 <b>${fHours(k.exceed_slots)}</b>).` : `굴뚝 ${c.nAll}개 모두 기준 초과 없음.`) +
      (where ? ` 가장 높았던 곳은 ${where}.` : "") +
      ` 전체 수신률 <b>${fRate(k.rate)}</b>.`;
  }
  return `<div class="verdict ${lead[0]}"><span class="pill">${lead[1]}</span><p>${body}</p></div>`;
}

const kpiCard = (label: string, big: string, sub: string, foot = "", cls = "") =>
  `<div class="k ${cls}"><small>${label}</small><strong>${big}</strong><span>${sub}</span>${foot ? `<em>${foot}</em>` : ""}</div>`;

function kpis(c: Ctx): string {
  const { now: k, prev: p } = c;
  const prevWord = "직전 기간";
  if (c.single) {
    const s = c.views[0];
    const cards = [kpiCard("기준 초과", fHours(s.exceed), `${s.exceed}칸 · 근접 ${s.near}칸`, p ? `${prevWord} ${fHours(p.exceed_slots)}` : `${prevWord} 자료 없음`, s.exceed ? "bad" : "")];
    for (const i of ITEMS) {
      const it = s.items[i];
      cards.push(kpiCard(`${LABEL[i]} 최고 (기준 대비)`, fPct(it.pct), it.max === null ? "값 없음" : `${fPpm(it.max)} ppm · ${tl(c.sp, it.maxAt)}`, `평균 ${fPpm(it.mean)} ppm`, tone(it.pct) === "na" ? "" : tone(it.pct)));
    }
    cards.push(kpiCard("수신률", fRate(s.rate), s.missing === null ? "자료 없음" : `값 없음 ${s.missing}/${c.sp.slots}칸`, s.gap ? `최장 공백 ${fHours(s.gap)}` : s.noRows ? "기간 전체 자료 없음" : "공백 없음", s.gap >= GAP_FLAG_SLOTS || s.noRows ? "gray" : ""));
    return `<div class="kpis c4">${cards.join("")}</div>`;
  }
  const topAt = parseTime(k.top_at);
  const cards = [
    kpiCard("기준 초과 굴뚝", `${k.exceed_stacks}<small>/ ${c.nAll}개</small>`, `합계 ${fHours(k.exceed_slots)} (${k.exceed_slots}칸)`, p ? `${prevWord} ${p.exceed_stacks}개 ${delta(k.exceed_stacks, p.exceed_stacks, "")}` : `${prevWord} 자료 없음`, k.exceed_stacks ? "bad" : ""),
    kpiCard("최고 기준 대비", fPct(k.top_pct), k.top_pct === null ? "값 없음" : `${esc(k.top_subject)} · ${esc(k.top_item)} ${tl(c.sp, topAt)}`, p ? `${prevWord} ${fPct(p.top_pct)}` : `${prevWord} 자료 없음`, tone(k.top_pct) === "na" ? "" : tone(k.top_pct)),
    kpiCard("근접(90~100%) 굴뚝", `${k.near_stacks}<small>개</small>`, `근접 ${fHours(k.near_slots)} (${k.near_slots}칸)`, "초과와 따로 셈", k.near_stacks ? "warn" : ""),
    kpiCard("전체 수신률", fRate(k.rate), `값 없음 ${k.missing}/${k.slots}칸`, p ? `${prevWord} ${fRate(p.rate)}` : `${prevWord} 자료 없음`, k.missing ? "gray" : ""),
  ];
  return `<div class="kpis c4">${cards.join("")}</div>`;
}

function stackTable(c: Ctx): string {
  const n = c.detail.length;
  const rh = c.onePage ? (c.aiOn ? 27 : 30) : Math.max(26, Math.min(40, Math.floor((c.aiOn ? 280 : 330) / n))); // 2장 틀은 굴뚝이 적을수록 넉넉하게, AI 상자가 열리면 줄인다
  const head = '<thead><tr><th class="n">#</th><th>굴뚝</th><th>상태</th><th class="n">초과</th><th>최고 기준 대비 <small>(0~150%, 눈금 100%)</small></th><th class="n"></th><th>최고값</th><th class="n">수신률</th></tr></thead>';
  const rows = c.detail.map((s, k) => {
    const it = s.worst ? s.items[s.worst] : null;
    const ex = s.exceed ? `${fHours(s.exceed)}<small>${s.exceed}칸</small>` : '<span class="muted">—</span>';
    const mx = it && s.worst ? `${LABEL[s.worst]} ${fPpm(it.max)} <small>ppm · ${tl(c.sp, it.maxAt)}</small>` : '<span class="muted">—</span>';
    return (
      `<tr style="height:${rh}px"><td class="n idx">${k + 1}</td><td class="nm"><b>${esc(s.site)}</b> ${esc(s.stack)}</td><td>${chips(s)}</td>` +
      `<td class="n ex">${ex}</td><td class="bc">${bullet(s.top)}</td><td class="n pv ${tone(s.top)}">${fPct(s.top)}</td><td class="mx">${mx}</td>` +
      `<td class="n ${s.rate !== null && s.rate < 90 ? "lowrate" : ""}">${fRate(s.rate)}</td></tr>`
    );
  });
  const more = c.nAll > n ? ` · 상위 ${n}곳(전체 ${c.nAll}곳은 부록 D와 CSV)` : "";
  const sub = c.views.some((s) => s.exceed) ? "초과 칸 많은 순, 같으면 공백 긴 순" : "공백 긴 순";
  return `<h2>굴뚝별 현황 <small>${sub}${more} · 초과 = 허용기준 100% 이상인 30분 칸</small></h2><table class="main">${head}<tbody>${rows.join("")}</tbody></table>`;
}

function prevRows(c: Ctx): string[][] {
  const { now: k, prev: p } = c;
  const hrs = (x: number | undefined) => (x === undefined ? "—" : fHours(x));
  const rows: string[][] = c.single
    ? [
        ["기준 초과 시간", fHours(k.exceed_slots), hrs(p?.exceed_slots), delta(k.exceed_slots * 0.5, p ? p.exceed_slots * 0.5 : null, "시간", 1)],
        ["최고 기준 대비", fPct(k.top_pct), p ? fPct(p.top_pct) : "—", delta(k.top_pct === null ? null : floorTo(k.top_pct, 0), p?.top_pct == null ? null : floorTo(p.top_pct, 0), "%p")],
        ["수신률", fRate(k.rate), p ? fRate(p.rate) : "—", delta(k.rate, p?.rate ?? null, "%p", 1, false)],
        ["근접 시간(90~100%)", fHours(k.near_slots), hrs(p?.near_slots), delta(k.near_slots * 0.5, p ? p.near_slots * 0.5 : null, "시간", 1)],
        ["값 없는 시간", fHours(k.missing), hrs(p?.missing), delta(k.missing * 0.5, p ? p.missing * 0.5 : null, "시간", 1)],
      ]
    : [
        ["기준 초과 굴뚝", `${k.exceed_stacks}개`, p ? `${p.exceed_stacks}개` : "—", delta(k.exceed_stacks, p?.exceed_stacks ?? null, "개")],
        ["기준 초과 시간", fHours(k.exceed_slots), hrs(p?.exceed_slots), delta(k.exceed_slots * 0.5, p ? p.exceed_slots * 0.5 : null, "시간", 1)],
        ["최고 기준 대비", fPct(k.top_pct), p ? fPct(p.top_pct) : "—", delta(k.top_pct === null ? null : floorTo(k.top_pct, 0), p?.top_pct == null ? null : floorTo(p.top_pct, 0), "%p")],
        ["전체 수신률", fRate(k.rate), p ? fRate(p.rate) : "—", delta(k.rate, p?.rate ?? null, "%p", 1, false)],
        ["근접 굴뚝(90~100%)", `${k.near_stacks}개`, p ? `${p.near_stacks}개` : "—", delta(k.near_stacks, p?.near_stacks ?? null, "개")],
        ["값 없는 시간", fHours(k.missing), hrs(p?.missing), delta(k.missing * 0.5, p ? p.missing * 0.5 : null, "시간", 1)],
      ];
  for (const i of ITEMS) {
    const ch = c.change[i];
    rows.push([`${LABEL[i]} 최고(ppm)`, fPpm(ch?.max_now ?? null), p ? fPpm(ch?.max_prev ?? null) : "—", delta(ch?.max_now ?? null, p ? (ch?.max_prev ?? null) : null, " ppm", 1)]);
  }
  return rows;
}

function gapRows(c: Ctx): string[][] {
  if (c.single) {
    const s = c.views[0];
    if (s.noRows) return [["전체", "기간 전체 자료 없음", "—"]];
    return ITEMS.filter((i) => s.items[i].gapMax > 0)
      .sort((a, b) => s.items[b].gapMax - s.items[a].gapMax)
      .map((i) => {
        const it = s.items[i];
        const more = it.gapCount > 1 ? ` <small>외 ${it.gapCount - 1}구간</small>` : "";
        return [LABEL[i], `${spanText(c.sp, it.gapFrom, it.gapTo)}${more}`, fHours(it.gapMax)];
      });
  }
  return c.views
    .filter((s) => s.gap > 0 || s.noRows)
    .sort((a, b) => (b.noRows ? c.sp.slots : b.gap) - (a.noRows ? c.sp.slots : a.gap) || a.name.localeCompare(b.name))
    .map((s) => {
      if (s.noRows) return [esc(s.name), "기간 전체 자료 없음", "—"];
      const more = s.gapCount > 1 ? ` <small>외 ${s.gapCount - 1}구간</small>` : "";
      return [esc(s.name), `${spanText(c.sp, s.gapFrom, s.gapTo)}${more}`, fHours(s.missing ?? 0)];
    });
}

/** 직전 기간 대비 표의 머리: 기간 이름이 길면(시각 포함) '~' 뒤에서 줄을 바꾼다 */
const prevHead = (c: Ctx) => ["항목", ...c.cols.map((x) => esc(x).replace("~", x.length > 12 ? "~<br>" : "~")), "변화"];

function bottomBlocks(c: Ctx): { left: string; right: string; ap: Set<string> } {
  const cap = (k: keyof typeof BODY_CAP) => BODY_CAP[k][c.onePage ? 1 : 0];
  const ap = new Set<string>();
  const head = prevHead(c);
  const pr = prevRows(c);
  let prev = tableHtml(head, pr.slice(0, cap("prev")), new Set([1, 2]), "compact prevt");
  if (pr.length > cap("prev")) {
    ap.add("A");
    prev += `<div class="more">전체 ${pr.length}개 항목 → 부록 A</div>`;
  }
  const gr = gapRows(c);
  let gaps = gr.length
    ? tableHtml([c.single ? "물질" : "굴뚝", "가장 긴 구간", c.single ? "길이" : "값 없음"], gr.slice(0, cap("gaps")), new Set([2]), "compact gapt")
    : '<div class="empty">값이 비어 있는 구간이 없습니다.</div>';
  if (gr.length > cap("gaps") || (!c.single && c.views.some((s) => s.gapCount > 1))) {
    ap.add("B");
    gaps += `<div class="more">${gr.length > cap("gaps") ? `외 ${gr.length - cap("gaps")}건 · ` : ""}굴뚝별 공백 전체 → 부록 B</div>`;
  }
  const judge = '<div class="empty">AI 판정(정상·주의·경고 등)과 근거는 준비 중입니다. 연결되면 이 자리에 표시됩니다.</div>';
  return {
    left: `<div><h3>직전 기간 대비 <small>비교 기간 ${esc(c.cols[1])}</small></h3>${prev}</div>`,
    right: `<div><h3>값이 비어 있는 구간</h3>${gaps}<h3>판정 상태</h3>${judge}</div>`,
    ap,
  };
}

function notes(c: Ctx, compact: boolean): string {
  const multi = !c.sp.oneDay;
  const items = [
    '초과 = 허용기준 100% 이상인 30분 칸(칸당 0.5시간). 90~100%는 "근접"으로 따로 셉니다.',
    '값이 없는 칸은 0이 아니라 "값 없음"으로 계산에서 뺍니다. 자료가 아예 없던 굴뚝은 "—"로 표시합니다. 기준 대비(%)·수신률은 내림해 표시합니다(99.6% → 99%).',
    ...(multi ? ["여러 날 리포트의 최장 공백은 날짜 경계에서 나뉘어 셀 수 있습니다. 그래프는 30분 칸(3일 이하)·날짜별 최고(31일 이하)·주별 최고로 그립니다."] : []),
    "공개 API 자료는 최소 약 70분 늦게 들어옵니다. 자료 기준 시각 이후 값은 포함되지 않았습니다. 상태 표시는 측정값으로 정한 사실이며 AI 판정이 아닙니다.",
    c.aiOn
      ? '참고용이며 법적 효력이 없습니다. 숫자·표·그래프는 측정 자료에서 코드로 만들었고, "AI" 표시가 있는 글만 AI가 쓴 해석입니다(틀릴 수 있음).'
      : "참고용이며 법적 효력이 없습니다. 모든 숫자와 문장은 측정 자료에서 코드로 만들었습니다.",
  ];
  if (compact) {
    // 1장 틀: 같은 항목을 짧게(두세 줄). AI 상자가 열려도 한 쪽에 들어가게 한다.
    const short = [
      '초과 = 허용기준 100% 이상인 30분 칸(칸당 0.5시간), 90~100%는 "근접"으로 따로 셈.',
      '값 없는 칸은 0이 아니라 "값 없음"(자료가 아예 없던 굴뚝은 —). 기준 대비·수신률은 내림(99.6% → 99%).',
      ...(multi ? ["여러 날의 최장 공백은 날짜 경계에서 나뉠 수 있음."] : []),
      "자료는 최소 약 70분 늦게 들어옴. 상태는 측정값으로 정한 사실이며 AI 판정이 아님. 참고용이며 법적 효력 없음.",
      c.aiOn ? '숫자·표·그래프는 코드가 만들고 "AI" 표시 글만 AI가 씀.' : "숫자와 문장은 모두 코드가 만듦.",
    ];
    return `<div class="notes"><b>기준과 한계</b> · ${short.join(" ")}</div>`;
  }
  return `<div class="notes"><b>기준과 한계</b><ul>${items.map((x) => `<li>${x}</li>`).join("")}</ul></div>`;
}

function rowCharts(c: Ctx, H: number): string {
  const rows = c.detail.map((s, k) => {
    const pol = s.worst ?? "nox";
    const it = s.items[pol];
    const pts = pointsFor(c.r, c.sp, s.key, pol, it.limit);
    const name = `<div class="rn"><span class="idx">${k + 1}</span><b>${esc(s.name)}</b></div>`;
    const top = s.worst ? `${LABEL[pol]} 최고 <b class="${tone(it.pct)}">${fPct(it.pct)}</b> · ${tl(c.sp, it.maxAt)}` : "값 없음";
    let info: string;
    let cls = "rc";
    let W = 530;
    if (c.onePage && c.aiOn) {
      // 1장 틀 + AI: 위 표와 겹치는 정보를 빼고 이름·최고·예측만
      info = `<div class="ri">${name}<div class="rs">${top}</div>${fcLine(c, s)}</div>`;
    } else if (c.aiOn) {
      // AI 줄이 하나 늘어나는 만큼 '최고'와 '초과'를 한 줄로 합친다(수신률은 1장째 표에 있다)
      const best = s.worst ? `${LABEL[pol]} <b class="${tone(it.pct)}">${fPct(it.pct)}</b>(${tl(c.sp, it.maxAt)})` : "값 없음";
      info = `<div class="ri">${name}<div>${chips(s)}</div><div class="rs">${best} · 초과 ${fHours(s.exceed)}</div>${fcLine(c, s)}</div>`;
      cls = "rc wide";
      W = 520;
    } else {
      info = `<div class="ri">${name}<div>${chips(s)}</div><div class="rs">${top}</div><div class="rs">초과 ${fHours(s.exceed)} · 수신 ${fRate(s.rate)}</div></div>`;
    }
    return `<div class="${cls}">${info}<div class="cv">${pts && pts.length ? chartSvg(c.sp, pts, W, H) : NO_CHART}</div></div>`;
  });
  return `<div class="rows">${rows.join("")}</div>`;
}

function chartTitle(c: Ctx): string {
  return c.sp.unit === "slot" ? (c.sp.oneDay ? "하루 추이" : "추이(30분 칸)") : c.sp.unit === "day" ? "날짜별 추이(그날 최고)" : "주별 추이(그 주 최고)";
}

// ── AI 요약·예측 자리 ─────────────────────────────────────────
/** AI 글 본문 표시 길이(글자). 넘치면 문장 끝에서 자르고 전문은 부록 E */
const AI_BODY_CHARS = { two: 230, one: 110, single: 120 } as const;
const AI_REASON_BODY_CHARS = 40;
const RISK_CLS: Record<string, string> = { 높음: "bad", 보통: "warn", 낮음: "ok", "판단 불가": "gray" };

function riskChip(f: Forecast | undefined): string {
  if (!f) return '<span class="chip gray">예측 없음</span>';
  const r = riskOf(f);
  return `<span class="chip ${RISK_CLS[r]}">${r}</span>`;
}
const fProb = (f: Forecast | undefined) => (!f || f.prob === null ? "—" : `${Math.round(f.prob * 100)}%`);

function aiMeta(ai: AiResult): string {
  const at = parseTime(ai.generated_at);
  return [ai.model ? esc(ai.model) : "", at ? `생성 ${mdDash(at)} ${hm(at)}` : ""].filter(Boolean).join(" · ");
}

/** 예측 대상 날짜: 서버가 준 target이 없으면 리포트 다음 날 */
function aiTarget(c: Ctx): string {
  if (c.ai.target) return esc(c.ai.target);
  const d = c.sp.midnight ? c.sp.end : new Date(c.sp.end.getTime() + 86_400_000);
  return `${mdSlash(d)}(${wd(d)})`;
}

/** 1장째 AI 상자. [HTML, 부록 E 필요]. 연결 전·실패도 한 줄로 자리를 지킨다(높이가 작아 쪽 나눔에 영향 없음). */
function aiBox(c: Ctx): [string, boolean] {
  const ai = c.ai;
  if (ai.status === "off") return ['<div class="ai off"><span class="ai-tag">AI</span> AI 요약·예측은 준비 중입니다. 연결되면 이 자리에 표시됩니다.</div>', false];
  if (ai.status === "failed") {
    const why = ai.error ? `(${esc(ai.error)})` : "";
    return [`<div class="ai fail"><span class="ai-tag">AI</span> 이번 리포트의 AI 요약·예측을 만들지 못했습니다${why}. 숫자·표·그래프는 측정 자료에서 정상적으로 만들었습니다.</div>`, false];
  }
  const kind = c.single ? "single" : c.onePage ? "one" : "two";
  const [text, wasCut] = cutText(ai.summary, AI_BODY_CHARS[kind]);
  const needE = wasCut || Object.keys(ai.forecasts).length > 0;
  const basis = parseTime(ai.basis_at);
  const stale = basis && c.asOf && basis < c.asOf ? `<span class="ai-stale">오래된 자료(~${mdDash(basis)} ${hm(basis)})</span>` : ""; // 머리 줄 안에 넣어 높이를 늘리지 않는다
  const more = needE ? '<span class="more">전문·근거 → 부록 E</span>' : "";
  const tgt = aiTarget(c);
  let side: string;
  if (c.single) {
    const f = ai.forecasts[c.views[0].key];
    if (!f) side = '<div class="ai-f"><b>AI 예측</b><div class="muted">이 굴뚝의 예측이 없습니다.</div></div>';
    else {
      const [rs] = cutText(f.reason, AI_REASON_BODY_CHARS);
      side =
        `<div class="ai-f"><b>AI 예측 · ${tgt} 초과 가능성</b><div class="ai-big">${riskChip(f)}<strong>${fProb(f)}</strong>` +
        `<span>예상 최고 ${fPct(f.peak_pct)} · ${esc(f.window) || "시간대 없음"}</span></div><div class="ai-r">${esc(rs)}</div></div>`;
    }
  } else {
    const fs = c.detail.map((s) => [s, ai.forecasts[s.key]] as const);
    const have = fs.filter(([, f]) => f && f.prob !== null) as Array<readonly [StackView, Forecast]>;
    const cnt = (["높음", "보통", "낮음"] as const).map((k) => `<span><span class="chip ${RISK_CLS[k]}">${k}</span>${have.filter(([, f]) => riskOf(f) === k).length}</span>`).join("");
    const miss = fs.length - have.length;
    const topn = c.onePage ? [] : [...have].sort((a, b) => (b[1].prob as number) - (a[1].prob as number)).slice(0, 3); // 1장 틀은 그래프 행마다 예측이 있으니 목록 생략
    const lst = topn.map(([s, f]) => `<li><b>${esc(s.name)}</b> ${riskChip(f)}${fProb(f)} <small>${esc(f.window)}</small></li>`).join("");
    side =
      `<div class="ai-f"><b>AI 예측 · ${tgt} 초과 가능성</b><div class="ai-cnt">${cnt}${miss ? `<span class="muted">예측 없음 ${miss}</span>` : ""}</div>` +
      (lst ? `<ol>${lst}</ol>` : '<div class="muted">굴뚝별 예측은 아래 그래프 행에 표시</div>') +
      "</div>";
  }
  return [
    `<div class="ai"><div class="ai-h"><span class="ai-tag">AI 요약</span><small>${aiMeta(ai)}${aiMeta(ai) ? " · " : ""}AI가 쓴 해석입니다. 숫자는 표·그래프가 기준입니다.</small>${stale}${more}</div>` +
      `<div class="ai-b"><p>${text ? esc(text) : '<span class="muted">요약 글이 없습니다.</span>'}</p>${side}</div></div>`,
    needE,
  ];
}

/** 그래프 행 왼쪽 정보 칸의 예측 한 줄. AI가 꺼져 있으면 빈 글자 */
function fcLine(c: Ctx, s: StackView): string {
  if (!c.aiOn) return "";
  const f = c.ai.forecasts[s.key];
  if (!f) return '<div class="rs fc">AI 예측 없음</div>';
  return `<div class="rs fc">AI 예측 ${riskChip(f)}${fProb(f)} <small>${esc(f.window)}</small></div>`;
}

function appendixE(c: Ctx): string {
  const ai = c.ai;
  const order = [...c.views].sort((a, b) => (ai.forecasts[b.key]?.prob ?? -1) - (ai.forecasts[a.key]?.prob ?? -1));
  const rows = order.map((s) => {
    const f = ai.forecasts[s.key];
    return [esc(s.name), riskChip(f), fProb(f), f ? fPct(f.peak_pct) : "—", f ? esc(f.window) : "—", f ? esc(f.reason) : '<span class="muted">이 굴뚝의 예측이 없습니다.</span>'];
  });
  const gen = parseTime(ai.generated_at);
  const basis = parseTime(ai.basis_at);
  const meta = gen && basis ? `모델 ${esc(ai.model) || "—"} · 생성 ${ymd(gen)} ${hm(gen)} · AI가 본 자료 ~${ymd(basis)} ${hm(basis)} · 예측 대상 ${aiTarget(c)}` : esc(ai.model);
  return (
    `<section class="ap keep"><h2>E. AI 요약·예측 (전문) <small>AI가 쓴 해석 · 틀릴 수 있음</small></h2>` +
    `<div class="ai-full"><div class="ai-meta">${meta}</div><p>${esc(ai.summary)}</p></div>` +
    (Object.keys(ai.forecasts).length ? tableHtml(["굴뚝", "위험", "초과 확률", "예상 최고", "예상 시간대", "근거"], rows, new Set([2, 3]), "fc") : "") +
    `<div class="more">위험 등급은 코드가 초과 확률로 정합니다: 높음 60% 이상 · 보통 30% 이상 · 낮음 그 밖.</div></section>`
  );
}

/** 굴뚝 하나: 기간을 6묶음 이하로 나눈 구간별 최고값 표 */
function segmentTable(c: Ctx, s: StackView): string {
  const series = ITEMS.map((i) => pointsFor(c.r, c.sp, s.key, i, s.items[i].limit));
  const n = series[0]?.length ?? 0;
  if (!n) return "";
  // 묶음 크기: 30분 칸이면 정시에 맞는 1·2·3·4·6·8·12·24시간 중 6묶음 이하가 되는 가장 작은 것, 날짜·주면 7묶음 이하
  const size = c.sp.unit === "slot" ? ([2, 4, 6, 8, 12, 16, 24, 48].find((k) => Math.ceil(n / k) <= 6) ?? Math.ceil(n / 6)) : Math.ceil(n / Math.min(7, n));
  const rows: string[][] = [];
  const bucketData = c.sp.unit !== "slot" ? ((c.r.summary.chart as { stacks?: SeriesStack<BucketPoint>[] }).stacks ?? []).find((x) => x.stack_key === s.key) : undefined;
  for (let lo = 0; lo < n; lo += size) {
    const hi = Math.min(n, lo + size);
    const a = series[0]![lo].t;
    const lastT = series[0]![hi - 1].t;
    const label = !a || !lastT ? "" : c.sp.unit === "slot" ? `${c.sp.oneDay ? hm(a) : `${mdSlash(a)} ${hm(a)}`}~${hm(new Date(lastT.getTime() + SLOT_MS)).replace(/^00:00$/, c.sp.oneDay ? "24:00" : "00:00")}` : hi - lo === 1 ? mdSlash(a) : `${mdSlash(a)}~${mdSlash(lastT)}`;
    const cells = ITEMS.map((i, k) => {
      const ps = (series[k] ?? []).slice(lo, hi).filter((p) => p.pct !== null);
      if (!ps.length) return '<span class="muted">값 없음</span>';
      const top = Math.max(...ps.map((p) => p.pct as number));
      if (c.sp.unit !== "slot") return `<span class="${tone(top)}">${fPct(top)}</span>`;
      const lim = s.items[i].limit;
      const ppm = lim ? (top * lim) / 100 : null;
      return `<span class="${tone(top)}">${ppm === null ? "" : ppm.toFixed(0)}</span> <small>ppm · ${fPct(top)}</small>`;
    });
    let ex: number, ok: number, tot: number;
    if (bucketData) {
      ex = ITEMS.reduce((t, i) => t + bucketData.items[i].slice(lo, hi).reduce((u, p) => u + p.exceed, 0), 0);
      ok = bucketData.items.nox.slice(lo, hi).reduce((u, p) => u + p.ok, 0);
      tot = bucketData.items.nox.slice(lo, hi).reduce((u, p) => u + p.expected, 0);
    } else {
      ex = series.reduce((t, ps) => t + (ps ?? []).slice(lo, hi).filter((p) => p.exceed).length, 0);
      ok = (series[0] ?? []).slice(lo, hi).filter((p) => !p.empty).length;
      tot = hi - lo;
    }
    rows.push([label, cells[0], cells[1], ex ? `${ex}칸` : '<span class="muted">—</span>', `${ok}/${tot}`]);
  }
  return tableHtml(["구간", "NOx 최고", "SOx 최고", "초과", "수신(NOx)"], rows, new Set([3, 4]), "compact");
}

function bodyPages(c: Ctx): { pages: string[]; ap: Set<string> } {
  const { left, right, ap } = bottomBlocks(c);
  const [box, needE] = aiBox(c);
  if (needE) ap.add("E");
  const top = verdict(c) + kpis(c) + box;
  const on = c.aiOn; // AI 상자가 크게 열리면 그래프 높이를 줄여 같은 쪽 수를 지킨다
  if (c.single) {
    const s = c.views[0];
    const charts = ITEMS.map((i) => {
      const pts = pointsFor(c.r, c.sp, s.key, i, s.items[i].limit);
      const lim = s.items[i].limit;
      return `<h2>${LABEL[i]} ${chartTitle(c)} <small>허용기준 ${lim === null ? "—" : `${lim} ppm`} 대비 %</small></h2><div class="single-ch">${pts && pts.length ? chartSvg(c.sp, pts, 680, on ? 88 : 124) : NO_CHART}</div>`;
    }).join("");
    const seg = segmentTable(c, s);
    return { pages: [top + charts + legend(c.sp) + `<div class="bottom single"><div><h3>구간별 최고값</h3>${seg || '<div class="empty">값이 없습니다.</div>'}</div><div>${left}${right}</div></div>` + notes(c, true)], ap };
  }
  const blocks = `<div class="bottom">${left}${right}</div>`;
  const n = c.detail.length;
  if (c.onePage) {
    const H = on ? (n <= 2 ? 78 : 64) : n <= 2 ? 100 : 74;
    return { pages: [top + stackTable(c) + `<h2>굴뚝별 ${chartTitle(c)} <small>굴뚝마다 기준 대비가 가장 높은 물질</small></h2>${legend(c.sp)}${rowCharts(c, H)}` + blocks + notes(c, true)], ap };
  }
  // 2장째 그래프 높이 공식. AI가 켜지면 1장째에 AI 상자가 들어가므로 '기준과 한계'를 2장째 아래로 옮기고 그만큼 그래프를 줄인다.
  const H = Math.max(64, Math.min(180, Math.floor((on ? 840 : 930) / n) - (on ? 24 : 16)));
  const p1 = top + stackTable(c) + blocks + (on ? "" : notes(c, false));
  const p2 = `<h2 class="first">굴뚝별 ${chartTitle(c)} <small>굴뚝 ${n}개 · 한 행에 하나 · 굴뚝마다 기준 대비가 가장 높은 물질</small></h2>${legend(c.sp)}${rowCharts(c, H)}` + (on ? notes(c, true) : "");
  return { pages: [p1, p2], ap };
}

function appendix(c: Ctx, ap: Set<string>, scope: string): string {
  if (!ap.size && c.nAll <= c.detail.length) return "";
  const dateText = c.sp.oneDay ? `${ymd(c.sp.start)}(${wd(c.sp.start)})` : esc(c.cols[0]);
  const what = ap.has("E") ? "본문 상한을 넘은 내용, AI 전문, 굴뚝별 물질 상세" : "본문 상한을 넘은 내용과 굴뚝별 물질 상세";
  const parts = [`<header class="mast appx"><div><div class="eyebrow">${esc(scope)} · ${dateText}</div><h1>${APPX_MARK}</h1></div><div class="date"><span>${what}</span></div></header>`];
  if (ap.has("A")) parts.push(`<section class="ap"><h2>A. 직전 기간 대비 (전체)</h2>${tableHtml(prevHead(c), prevRows(c), new Set([1, 2]), "prevt")}</section>`);
  if (ap.has("B")) {
    const rows = c.views
      .filter((s) => s.gap > 0 || s.noRows)
      .sort((a, b) => b.gap - a.gap || a.name.localeCompare(b.name))
      .map((s) => [
        esc(s.name),
        s.noRows ? "—" : `${s.gapCount}개`,
        s.noRows ? "기간 전체" : fHours(s.missing ?? 0),
        s.noRows ? "자료 없음" : ITEMS.filter((i) => s.items[i].gapMax > 0).map((i) => `${LABEL[i]} ${spanText(c.sp, s.items[i].gapFrom, s.items[i].gapTo)} <small>${fHours(s.items[i].gapMax)}</small>`).join(" · "),
      ]);
    parts.push(`<section class="ap"><h2>B. 값이 비어 있는 구간 (굴뚝별) <small>구간 수는 물질별 합 · 오른쪽은 물질마다 가장 긴 구간</small></h2>${tableHtml(["굴뚝", "구간 수", "값 없음", "가장 긴 구간(시작~끝, 길이)"], rows, new Set([1, 2]), "gapfull")}</section>`);
  }
  const det = c.views.map((s) => {
    const row = [`<b>${esc(s.name)}</b>`, fRate(s.rate)];
    for (const i of ITEMS) {
      const it = s.items[i];
      const has = it.nRows > 0;
      row.push(`${fPpm(it.max)} <small>${tl(c.sp, it.maxAt)}</small>`, `<span class="${tone(it.pct)}">${fPct(it.pct)}</span>`, fPpm(it.mean), has && it.exceed ? String(it.exceed) : "—", has && it.near ? String(it.near) : "—");
    }
    return row;
  });
  const head = ["굴뚝", "수신률", ...ITEMS.flatMap((i) => ["최고 ppm", "대비", "평균", "초과", "근접"].map((h) => `${LABEL[i]} ${h}`))];
  const cut = c.nAll > c.views.length ? ` 화면에 받은 ${c.views.length}곳만 실었습니다(전체 ${c.nAll}곳은 CSV).` : "";
  parts.push(`<section class="ap"><h2>D. 굴뚝별 물질 상세</h2>${tableHtml(head, det, new Set(Array.from({ length: 11 }, (_, k) => k + 1)), "dense")}<div class="more">초과·근접은 30분 칸 수. 최고값 옆은 시각.${cut}</div></section>`);
  if (ap.has("E")) parts.push(appendixE(c)); // 부록 맨 뒤, 쪽에서 쪼개지 않는다
  return parts.join("");
}

const FONT = "'Pretendard','Malgun Gothic','Apple SD Gothic Neo',sans-serif";
const CSS = `
@page { size: A4; margin: 14mm 13mm 15mm 13mm;
  @bottom-left { content: "굴뚝 TMS 운영 요약 리포트 · 참고용(법적 효력 없음)"; font: 7pt ${FONT}; color:#8a969e; }
  @bottom-right { content: counter(page) " / " counter(pages); font: 7.5pt ${FONT}; color:#5b6770; } }
:root { --ink:#1d2a33; --sub:#5b6770; --mute:#8a969e; --line:#e3e8eb; --head:#f3f6f8; --brand:#1f5f7a;
  --bad:#c0392b; --badbg:#fdecea; --warn:#b7791f; --warnbg:#fdf4e1; --ok:#2e7d50; --okbg:#e8f5ee; --gray:#6b7780; --graybg:#eef1f3; --ai:#5a4f9c; --aibg:#f7f5fd; }
* { box-sizing:border-box; }
html, body { background:#fff; }
body { margin:0; font-family:${FONT}; color:var(--ink); font-size:9pt; line-height:1.38;
  -webkit-print-color-adjust:exact; print-color-adjust:exact; font-variant-numeric:tabular-nums; }
.defs { position:absolute; }
.pb { break-before:page; }
.mast { display:flex; justify-content:space-between; align-items:flex-end; gap:12px; padding-bottom:6px; border-bottom:2px solid var(--brand); }
.eyebrow { font-size:7.8pt; color:var(--brand); font-weight:700; letter-spacing:.02em; }
h1 { font-size:16pt; margin:1px 0 0; letter-spacing:-.01em; }
.date { text-align:right; flex:none; } .date b { display:block; font-size:12pt; } .date span { font-size:7.8pt; color:var(--sub); }
.metaline { display:flex; gap:4px 16px; flex-wrap:wrap; font-size:7.8pt; color:var(--sub); padding:5px 0 8px; } .metaline b { color:var(--ink); font-weight:700; }
.verdict { display:flex; gap:10px; align-items:center; padding:6px 11px; border-radius:6px; margin-bottom:8px; }
.verdict p { margin:0; font-size:9.6pt; } .verdict .pill { flex:none; font-size:8pt; font-weight:700; color:#fff; border-radius:10px; padding:2px 9px; }
.verdict.bad { background:var(--badbg); } .verdict.bad .pill { background:var(--bad); }
.verdict.warn { background:var(--warnbg); } .verdict.warn .pill { background:var(--warn); }
.verdict.ok { background:var(--okbg); } .verdict.ok .pill { background:var(--ok); }
.verdict.gray { background:var(--graybg); } .verdict.gray .pill { background:var(--gray); }
.kpis { display:grid; gap:7px; margin-bottom:4px; } .kpis.c4 { grid-template-columns:repeat(4,1fr); }
.k { border:1px solid var(--line); border-top:3px solid #c9d3d9; border-radius:5px; padding:6px 9px 6px; min-width:0; }
.k small { display:block; font-size:7.6pt; color:var(--sub); } .k strong { display:block; font-size:17pt; line-height:1.15; margin:1px 0; }
.k strong small { display:inline; font-size:9pt; color:var(--sub); font-weight:400; margin-left:2px; }
.k span { display:block; font-size:7.6pt; color:var(--sub); line-height:1.3; }
.k em { display:block; font-style:normal; font-size:7.4pt; color:var(--mute); margin-top:2px; border-top:1px dotted var(--line); padding-top:2px; }
.k.bad { border-top-color:var(--bad); } .k.bad strong { color:var(--bad); }
.k.warn { border-top-color:var(--warn); } .k.warn strong { color:var(--warn); }
.k.gray { border-top-color:#9aa5ad; } .k.ok { border-top-color:var(--ok); }
h2 { font-size:10.5pt; margin:10px 0 5px; display:flex; align-items:baseline; gap:8px; break-after:avoid; }
h2::before { content:""; width:4px; height:12px; background:var(--brand); border-radius:1px; align-self:center; flex:none; }
h2 small, h3 small { font-size:7.6pt; color:var(--mute); font-weight:400; }
h2.first { margin-top:0; }
h3 { font-size:9pt; margin:8px 0 4px; color:var(--ink); break-after:avoid; } .bottom h3:first-child { margin-top:0; }
table { width:100%; border-collapse:collapse; font-size:8.3pt; }
thead { display:table-header-group; } tr { break-inside:avoid; }
th { background:var(--head); color:var(--sub); font-weight:700; font-size:7.6pt; text-align:left; padding:4px 6px; border-bottom:1px solid #cfd8dd; white-space:nowrap; }
td { padding:3px 6px; border-bottom:1px solid var(--line); vertical-align:middle; }
td.n, th.n { text-align:right; white-space:nowrap; }
td small { color:var(--mute); font-size:7.2pt; margin-left:3px; }
table.main td { padding-top:0; padding-bottom:0; } table.main tbody tr:nth-child(even) { background:#fafbfc; }
.idx { color:var(--mute); width:18px; } td.nm { white-space:nowrap; } td.ex small { display:block; margin:0; line-height:1; }
td.bc { width:28%; padding-right:2px; } td.pv { font-weight:700; width:38px; padding-left:2px; } td.mx { white-space:nowrap; font-size:7.9pt; }
.bad { color:var(--bad); } .warn { color:var(--warn); } .muted { color:var(--mute); } .lowrate { color:var(--warn); font-weight:700; }
.bul { position:relative; height:9px; background:#f0f3f5; border-radius:2px; } .bul.none { background:repeating-linear-gradient(45deg,#f0f3f5 0 3px,#fff 3px 6px); }
.bul i { position:absolute; top:0; bottom:0; border-radius:2px; } .bul .b0 { left:0; background:#b9c6cf; } .bul .b0.warn { background:#e8b54d; }
.bul .b1 { background:var(--bad); border-radius:0 2px 2px 0; } .bul .t100 { position:absolute; top:-3px; bottom:-3px; border-left:1.5px solid #5b2018; }
.chip { display:inline-block; font-size:7pt; font-weight:700; line-height:1; padding:2.5px 5px; border-radius:3px; margin-right:3px; white-space:nowrap; }
.chip.bad { background:var(--badbg); color:var(--bad); } .chip.warn { background:var(--warnbg); color:var(--warn); }
.chip.gray { background:var(--graybg); color:var(--gray); } .chip.ok { background:var(--okbg); color:var(--ok); }
.bottom { display:grid; grid-template-columns:1.1fr 1fr; gap:14px; margin-top:10px; break-inside:avoid; }
.bottom.single { grid-template-columns:1fr 1fr; }
table.compact td { padding:2.5px 5px; } table.compact th { padding:3px 5px; }
.d { font-weight:700; white-space:nowrap; font-size:7.9pt; } .d.bad { color:var(--bad); } .d.good { color:var(--ok); } .d.flat { color:var(--mute); font-weight:400; }
.k em .d { font-size:7.2pt; }
.more { font-size:7.4pt; color:var(--brand); margin-top:3px; }
.empty { font-size:8pt; color:var(--sub); background:#f7f9fa; border:1px dashed #d5dde2; border-radius:4px; padding:6px 8px; }
.legend { display:flex; flex-wrap:wrap; gap:3px 12px; font-size:7.4pt; color:var(--sub); margin:0 0 5px; align-items:center; }
.legend span { display:inline-flex; align-items:center; gap:4px; } .legend .muted { margin-left:auto; }
.rows { display:flex; flex-direction:column; gap:4px; }
.rc { display:grid; grid-template-columns:150px 1fr; gap:8px; align-items:center; border:1px solid var(--line); border-radius:5px; padding:3px 6px 2px 8px; break-inside:avoid; }
.rc.wide { grid-template-columns:172px 1fr; }
.ri { font-size:7.8pt; line-height:1.35; min-width:0; } .rn { display:flex; gap:5px; align-items:baseline; margin-bottom:2px; } .rn b { font-size:8.8pt; white-space:nowrap; overflow:hidden; text-overflow:ellipsis; min-width:0; }
.rs { color:var(--sub); } table.main td:nth-child(3) { white-space:nowrap; } .rs b { font-size:9pt; }
.ch { display:block; } .ch .ax { font-size:8px; fill:#8a969e; } .ch .ax.strong { fill:#9b2c1f; font-weight:700; } .ch .gapl { fill:#6b7780; font-size:7.5px; }
.ch .pk { font-size:8.5px; font-weight:700; fill:#2f5d7c; } .ch .pk.bad { fill:var(--bad); } .ch .pk.warn { fill:var(--warn); }
.single-ch { border:1px solid var(--line); border-radius:5px; padding:4px 6px 2px; margin-bottom:4px; }
.notes { margin-top:10px; padding:6px 10px; background:#f7f9fa; border-radius:5px; font-size:7.4pt; color:var(--sub); break-inside:avoid; }
.notes b { color:var(--ink); font-size:7.8pt; } .notes ul { margin:2px 0 0; padding-left:14px; } .notes li { margin:0; }
.mast.appx { margin-bottom:6px; } .mast.appx h1 { font-size:14pt; }
.ai { margin:8px 0 2px; border:1px solid #dcd6f0; border-left:3px solid var(--ai); background:var(--aibg); border-radius:5px; padding:6px 10px 6px; break-inside:avoid; overflow-wrap:anywhere; }
.ai.off, .ai.fail { font-size:7.8pt; color:var(--sub); padding:4px 10px; } .ai.fail { border-left-color:var(--warn); background:#fffaf0; border-color:#f0e2bf; }
.ai-tag { white-space:nowrap; flex:none; display:inline-block; font-size:7pt; font-weight:700; color:#fff; background:var(--ai); border-radius:3px; padding:1.5px 5px; margin-right:4px; line-height:1.2; }
.ai-h { display:flex; align-items:center; gap:6px; margin-bottom:3px; } .ai-h small { font-size:7pt; color:var(--mute); overflow:hidden; text-overflow:ellipsis; white-space:nowrap; min-width:0; }
.ai-h .more { margin:0 0 0 auto; color:var(--ai); white-space:nowrap; flex:none; }
.ai-b { display:grid; grid-template-columns:1.45fr 1fr; gap:12px; } .ai-b p { margin:0; font-size:8.4pt; line-height:1.5; color:#2c2a3a; }
.ai-f { border-left:1px dashed #cfc8e8; padding-left:10px; font-size:7.8pt; min-width:0; } .ai-f > b { display:block; font-size:7.6pt; color:var(--ai); margin-bottom:2px; }
.ai-cnt { display:flex; flex-wrap:wrap; gap:2px 8px; margin-bottom:2px; } .ai-cnt > span { white-space:nowrap; }
.ai-f ol { margin:0; padding-left:14px; } .ai-f li { white-space:nowrap; overflow:hidden; text-overflow:ellipsis; } .ai-f li small { color:var(--mute); }
.ai-big { display:flex; align-items:baseline; gap:6px; flex-wrap:wrap; } .ai-big strong { font-size:15pt; line-height:1.1; } .ai-big span { color:var(--sub); }
.ai-r { color:var(--sub); margin-top:2px; } .ai-stale { font-size:7pt; font-weight:700; color:#8a5a00; background:#fff4d6; border-radius:3px; padding:1px 6px; white-space:nowrap; flex:none; }
.rs.fc { color:var(--ai); } .rs.fc .chip { margin-left:3px; }
.ai-full { background:var(--aibg); border-left:3px solid var(--ai); border-radius:4px; padding:6px 10px; margin-bottom:6px; overflow-wrap:anywhere; }
.ai-full p { margin:3px 0 0; font-size:8.3pt; line-height:1.55; } .ai-meta { font-size:7.4pt; color:var(--mute); }
table.fc td:last-child { overflow-wrap:anywhere; font-size:7.8pt; } table.fc td:first-child { white-space:nowrap; }
section.ap.keep { break-inside:avoid; }
section.ap { margin-bottom:4px; } table.gapfull td:first-child { white-space:nowrap; } table.gapfull td:last-child { font-size:7.8pt; }
table.gapt td:nth-child(-n+2) { white-space:nowrap; } table.gapt td small { display:block; margin:0; line-height:1.1; }
table.prevt th.n { white-space:normal; line-height:1.25; } table.prevt td:first-child { white-space:nowrap; }
table.dense { font-size:7.6pt; } table.dense td, table.dense th { padding:2.5px 4px; } table.dense td:first-child { white-space:nowrap; }
`;

const fmtNow = (d: Date) => `${ymd(d)} ${hm(d)}`;

/** 리포트 결과 → 인쇄용 HTML(한 문서). fontCss: Pretendard @font-face 규칙(인쇄 창에 같이 넣는다).
 *  ai: AI 요약·예측(없으면 summary.ai, 그것도 없으면 연결 전 "준비 중"). 어떤 모양이 와도 normalizeAi를 거친다. */
export function reportHtml(r: ToolResultView, opts: { now?: Date; fontCss?: string; ai?: unknown } = {}): { html: string; bodyPages: number } {
  const sp = spanOf(r);
  const expected = num(r.summary.expected_slots) ?? sp.slots;
  const sec = (r.summary.sections ?? {}) as { overview?: Record<string, unknown>; kpi?: { now: Kpi; prev: Kpi | null }; change?: { cols?: string[]; items?: Record<string, { max_now: number | null; max_prev: number | null }> } };
  const views = r.rows.map((row) => stackView(row, expected));
  const single = Boolean(sec.overview?.single) || (views.length === 1 && num(sec.overview?.n_stacks) === 1);
  const detail = views.slice(0, single ? 1 : DETAIL_CAP);
  const fallbackKpi: Kpi = { exceed_stacks: 0, exceed_slots: 0, near_stacks: 0, near_slots: 0, top_pct: null, top_subject: null, top_item: null, top_at: null, missing: 0, slots: 0, rate: null };
  const c: Ctx = {
    r, sp, views, detail, single, onePage: single || detail.length <= 3, nAll: num(sec.overview?.n_stacks) ?? views.length,
    now: sec.kpi?.now ?? fallbackKpi, prev: sec.kpi?.prev && sec.kpi.prev.slots > 0 && sec.kpi.prev.missing < sec.kpi.prev.slots ? sec.kpi.prev : null,
    cols: [sec.change?.cols?.[0] ?? "이번", sec.change?.cols?.[1] ?? "직전"],
    change: { nox: sec.change?.items?.nox ?? { max_now: null, max_prev: null }, sox: sec.change?.items?.sox ?? { max_now: null, max_prev: null } },
    ai: AI_OFF,
    aiOn: false,
    asOf: parseTime(r.meta.as_of),
  };
  c.ai = normalizeAi(opts.ai ?? (r.summary as { ai?: unknown }).ai);
  c.aiOn = c.ai.status === "ok";
  const made = fmtNow(opts.now ?? new Date());
  const scope = String(sec.overview?.target ?? r.title);
  const { pages, ap } = bodyPages(c);
  pages[0] = header(c, made) + pages[0];
  let secs = pages.map((p, k) => `<section class="rep${k ? " pb" : ""}">${p}</section>`).join("");
  const apx = appendix(c, ap, scope);
  if (apx) secs += `<section class="rep pb">${apx}</section>`;
  const title = `${scope} 운영 요약 리포트`;
  const html = `<!doctype html><html lang="ko"><head><meta charset="utf-8"><title>${esc(title)}</title><style>${opts.fontCss ?? ""}${CSS}</style></head><body>${SVG_DEFS}${secs}</body></html>`;
  return { html, bodyPages: pages.length };
}
