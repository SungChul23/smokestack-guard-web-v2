// 리포트 내려받기(spec 322 FR-6, 결정 2026-12-01): CSV와 PDF를 브라우저에서 만든다. 모델·서버 PDF 라이브러리는 쓰지 않는다.
// - CSV: 서버가 만든 33열(여러 날이면 34열) 그대로(summary.csv_columns·csv_rows). 첫 줄은 열 이름, 안내 행은 넣지 않고
//   열 설명은 따로 `_열설명.csv`로 받는다. UTF-8 BOM + CRLF(엑셀에서 한글이 깨지지 않게). 값이 없는 칸은 빈칸이다.
//   전국 일일처럼 화면에 다 못 보낸 행이 있으면 서버의 전체 행(GET /agent/report/daily)을 받아 쓴다.
// - PDF: 인쇄용 문서(reportPdf.ts)를 숨은 창(iframe)에 만들고, 글꼴(Pretendard)이 다 들어온 뒤 브라우저 인쇄를 연다.
//   글꼴 파일은 저장소에 넣어 번들한다(src/agent/fonts, SIL OFL 1.1). PC마다 같은 글꼴 → 같은 쪽 나눔.
import type { ToolColumn, ToolResultView } from "./cards/ToolTable";
import pretendardBold from "./fonts/Pretendard-Bold.woff2?url";
import pretendardRegular from "./fonts/Pretendard-Regular.woff2?url";
import { reportHtml } from "./reportPdf";

// 인쇄 문서는 400·700만 쓴다(검증한 PDF에 들어간 글꼴이 이 둘뿐이었다). 600은 받지 않는다.
const REPORT_FONTS: Array<[number, string]> = [
  [400, pretendardRegular],
  [700, pretendardBold],
];

const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/;

/** 칸 값 → CSV 글자. 시각은 "2026-11-11 12:30", 없음은 빈칸 */
function csvValue(v: unknown): string {
  if (v === null || v === undefined) return "";
  const s = typeof v === "string" && ISO.test(v) ? `${v.slice(0, 10)} ${v.slice(11, 16)}` : String(v);
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function columnTitle(c: ToolColumn): string {
  return c.unit ? `${c.label}(${c.unit})` : c.label;
}

/** BOM + 줄마다 쉼표로 이은 값(CRLF) */
export function csvText(lines: unknown[][]): string {
  return "﻿" + lines.map((l) => l.map(csvValue).join(",")).join("\r\n") + "\r\n";
}

/** 결과 표의 열 그대로(서버 CSV 열이 없는 예전 결과용) */
export function toCsv(columns: ToolColumn[], rows: Record<string, unknown>[]): string {
  return csvText([columns.map(columnTitle), ...rows.map((r) => columns.map((c) => r[c.key]))]);
}

export function fileName(result: ToolResultView, ext: string, suffix = ""): string {
  const base = `${result.title || "리포트"}_${result.meta.period_label ?? ""}`.trim();
  return `${base.replace(/[\\/:*?"<>|]+/g, "_").replace(/\s+/g, "_")}${suffix}.${ext}`;
}

export function saveFile(name: string, body: string, type: string): void {
  const url = URL.createObjectURL(new Blob([body], { type }));
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

interface CsvColumn { key: string; label: string; unit: string; desc: string }
interface CsvBody { columns: CsvColumn[]; rows: string[][]; guide: string[][] | null }

function csvOf(result: ToolResultView): CsvBody | null {
  const s = result.summary as { csv_columns?: CsvColumn[]; csv_rows?: string[][]; csv_guide?: string[][] };
  if (!s?.csv_columns?.length || !Array.isArray(s.csv_rows)) return null;
  return { columns: s.csv_columns, rows: s.csv_rows, guide: s.csv_guide ?? null };
}

/** 화면에 다 못 보낸 행이 있는 전국 일일이면 서버의 전체 CSV 행을 받는다. 없거나 실패하면 화면의 것 그대로. */
export async function csvForDownload(result: ToolResultView, baseUrl: string, headers: Record<string, string>): Promise<CsvBody | null> {
  const mine = csvOf(result);
  const full = Number(result.summary?.n_rows_full ?? 0);
  const day = typeof result.meta.start === "string" ? result.meta.start.slice(0, 10) : "";
  if (!mine || !full || full <= mine.rows.length || !day || !baseUrl) return mine;
  try {
    const r = await fetch(`${baseUrl}/agent/report/daily?day=${day}`, { headers });
    if (!r.ok) return mine;
    const body = (await r.json()) as { csv_columns?: CsvColumn[]; csv_rows?: string[][]; csv_guide?: string[][] };
    return body.csv_rows?.length && body.csv_columns?.length ? { columns: body.csv_columns, rows: body.csv_rows, guide: body.csv_guide ?? mine.guide } : mine;
  } catch {
    return mine;
  }
}

/** 데이터 CSV와 열 설명 CSV를 받는다. 받은 굴뚝 행 수를 돌려준다. */
export async function downloadCsv(result: ToolResultView, baseUrl: string, headers: Record<string, string>): Promise<number> {
  const body = await csvForDownload(result, baseUrl, headers);
  if (!body) {
    saveFile(fileName(result, "csv"), toCsv(result.columns, result.rows), "text/csv;charset=utf-8");
    return result.rows.length;
  }
  saveFile(fileName(result, "csv"), csvText([body.columns.map((c) => c.label), ...body.rows]), "text/csv;charset=utf-8");
  const guide = body.guide ?? [["열 이름", "단위", "설명"], ...body.columns.map((c) => [c.label, c.unit, c.desc])];
  setTimeout(() => saveFile(fileName(result, "csv", "_열설명"), csvText(guide), "text/csv;charset=utf-8"), 300); // 두 파일을 연달아 받으면 막는 브라우저가 있어 조금 띄운다
  return body.rows.length;
}

/** 인쇄 창에 넣을 Pretendard @font-face 규칙(번들된 글꼴 파일 주소). 파일은 인쇄할 때만 받는다. */
export function reportFontCss(): string {
  return REPORT_FONTS.map(([w, url]) => `@font-face { font-family:'Pretendard'; font-weight:${w}; font-style:normal; font-display:block; src:url('${url}') format('woff2'); }`).join("\n");
}

/** 인쇄 창의 글꼴이 다 들어올 때까지 기다린다(최대 timeoutMs). 글꼴이 늦으면 대체 글꼴로 찍힌다. */
export async function waitForFonts(doc: Document, timeoutMs = 4000): Promise<void> {
  const fonts = (doc as Document & { fonts?: FontFaceSet }).fonts;
  if (!fonts) return;
  void doc.body?.offsetHeight; // 배치를 한 번 해야 글꼴을 받기 시작하는 브라우저가 있다
  const loads = REPORT_FONTS.map(([w]) => fonts.load(`${w} 10pt 'Pretendard'`, "가나다"));
  await Promise.race([Promise.all([...loads, fonts.ready]).then(() => undefined), new Promise<void>((ok) => setTimeout(ok, timeoutMs))]).catch(() => undefined);
}

/** 숨은 창에 인쇄용 문서를 만들고, 글꼴을 기다린 뒤 인쇄를 연다(PDF로 저장은 인쇄 창에서 고른다). */
export async function printReport(result: ToolResultView): Promise<void> {
  const frame = document.createElement("iframe");
  frame.setAttribute("aria-hidden", "true");
  // 크기 0이면 배치가 안 되어 글꼴을 받지 않는 브라우저가 있다: A4 폭으로 화면 밖에 둔다
  Object.assign(frame.style, { position: "fixed", left: "-10000px", top: "0", width: "794px", height: "1123px", border: "0" });
  document.body.appendChild(frame);
  const doc = frame.contentDocument;
  const win = frame.contentWindow;
  if (!doc || !win) {
    frame.remove();
    return;
  }
  doc.open();
  doc.write(reportHtml(result, { fontCss: reportFontCss() }).html);
  doc.close();
  await waitForFonts(doc);
  // 크롬은 숨은 창(iframe)을 인쇄해도 'PDF로 저장' 기본 파일 이름을 바깥 페이지 제목으로 정한다.
  // 그래서 인쇄하는 동안만 바깥 제목을 CSV와 같은 파일 이름으로 바꾸고, 인쇄가 끝나면 되돌린다.
  const name = fileName(result, "pdf").replace(/\.pdf$/, "");
  doc.title = name;
  const before = document.title;
  document.title = name;
  let restored = false;
  const restore = () => {
    if (restored) return;
    restored = true;
    document.title = before;
  };
  win.addEventListener("afterprint", restore, { once: true });
  window.addEventListener("afterprint", restore, { once: true });
  win.focus();
  win.print();
  setTimeout(restore, 1_000); // print()가 바로 돌아오는 브라우저도 제목은 1초 뒤 되돌린다(대화상자는 그 전에 이름을 읽는다)
  setTimeout(() => frame.remove(), 60_000); // 인쇄 창이 닫힌 뒤 지운다
}
