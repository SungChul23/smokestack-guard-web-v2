// 운영 요약 리포트의 AI 요약·예측 자리(spec 322 개선안 2차, report_ai.py를 옮김).
// 리포트는 AI 결과를 '받아서 보여 주기만' 한다. 아직 연결 전이라 기본은 off("준비 중" 한 줄)다.
// - 위험 등급(높음·보통·낮음)은 모델이 아니라 코드가 확률로 정한다(같은 확률이면 항상 같은 등급).
// - AI 글은 '해석'으로 표시한다. 숫자의 기준은 코드가 만든 표·그래프다.
// - 계약을 지키지 않은 입력(너무 긴 글, 마크다운, 제어 문자, 범위 밖 숫자, 모르는 상태)도 여기서 정리해 틀이 깨지지 않게 한다.

/** 코드가 정하는 위험 등급 구간(확률 0~1). 기획 확정 전 값이라 바꾸면 이곳만 고친다. */
export const RISK_BANDS: ReadonlyArray<readonly [number, string]> = [
  [0.6, "높음"],
  [0.3, "보통"],
  [0, "낮음"],
];
// 입력 상한: 이보다 길면 자른다(무한히 긴 응답 방지). 본문 표시 길이는 렌더러가 틀별로 따로 정한다.
export const SUMMARY_HARD_CHARS = 1500;
export const REASON_HARD_CHARS = 200;
export const WINDOW_HARD_CHARS = 24;

export interface Forecast {
  /** 예측 대상 기간 안에 초과가 한 번이라도 날 확률 0~1. 없으면 null */
  prob: number | null;
  /** 예상 최고 기준 대비(%) */
  peak_pct: number | null;
  /** 예상 최고 시간대, 예: "13:00~16:00" */
  window: string;
  /** 근거 한두 문장 */
  reason: string;
}

export interface AiResult {
  /** ok | off(연결 전) | failed(이번 실행 실패) */
  status: "ok" | "off" | "failed";
  summary: string;
  /** 굴뚝 키(stack_key) → 예측 */
  forecasts: Record<string, Forecast>;
  model: string;
  generated_at: string | null;
  /** 모델이 본 자료의 마지막 시각 */
  basis_at: string | null;
  /** 예측 대상 기간, 예: "2026-11-27 00:00~24:00" */
  target: string;
  error: string;
}

export const AI_OFF: AiResult = { status: "off", summary: "", forecasts: {}, model: "", generated_at: null, basis_at: null, target: "", error: "" };

export function riskOf(f: Forecast): string {
  if (f.prob === null) return "판단 불가";
  return (RISK_BANDS.find(([lo]) => (f.prob as number) >= lo) ?? RISK_BANDS[RISK_BANDS.length - 1])[1];
}

const MD: Array<[RegExp, string]> = [
  [/\[([^\]]+)\]\([^)]*\)/g, "$1"], // [글](링크) → 글
  [/`{1,3}([^`]*)`{1,3}/g, "$1"], // `코드`
  [/(\*\*|__|\*|_)(\S[^*_]*?)\1/g, "$2"], // 굵게·기울임
  [/^\s{0,3}#{1,6}\s.*$/gm, ""], // 제목 줄은 통째로 뺀다(상자에 이미 'AI 요약' 제목이 있다)
  [/^\s*(?:[-*•·]|\d+[.)])\s+/gm, ""], // 목록 기호
  [/^\s*>\s?/gm, ""], // 인용
  [/\*\*|__|```/g, ""], // 짝이 안 맞아 남은 강조 기호
];

/** limit 글자 안에서 문장 끝에 맞춰 자른다. 문장 끝이 너무 앞이면 글자에서 자르고 '…'. [잘린 글, 잘렸나] */
export function cutText(s: string, limit: number): [string, boolean] {
  const chars = Array.from(s);
  if (chars.length <= limit) return [s, false];
  const head = chars.slice(0, limit).join("");
  const ends = Array.from(head.matchAll(/[.!?。](?=\s|$)/g), (m) => Array.from(head.slice(0, (m.index ?? 0) + 1)).length);
  const last = ends[ends.length - 1];
  if (last !== undefined && last >= limit * 0.5) return [chars.slice(0, last).join("").trimEnd(), true];
  return [chars.slice(0, limit - 1).join("").trimEnd() + "…", true];
}

/** AI 글 → 평문 한 문단. 마크다운·제어 문자 제거, 공백 정리, 상한 적용(HTML 이스케이프는 렌더러가 한다).
 *  sentences=false는 모델 이름·시간대·오류처럼 문장이 아닌 짧은 값(마침표를 붙이지 않음). */
export function cleanText(s: unknown, hard = SUMMARY_HARD_CHARS, sentences = true): string {
  if (s === null || s === undefined || s === "") return "";
  let t = String(s).normalize("NFC");
  t = Array.from(t)
    .filter((ch) => ch === "\n" || ch === "\t" || !/\p{C}/u.test(ch))
    .join("");
  for (const [pat, rep] of MD) t = t.replace(pat, rep);
  const lines = t
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  t = lines.map((l) => (!sentences || ".!?。다요".includes(l[l.length - 1]) ? l : `${l}.`)).join(" "); // 목록이던 줄도 문장으로 잇는다
  t = t.replace(/\s+/g, " ").trim();
  return cutText(t, hard)[0];
}

const finite = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : typeof v === "string" && v.trim() !== "" && Number.isFinite(Number(v)) ? Number(v) : null);
const isoOrNull = (v: unknown): string | null => (typeof v === "string" && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(v) ? v : null);

/** 렌더러에 넘기기 전 한 번 거친다. 없음·이상한 모양도 받아서 안전한 AiResult로. */
export function normalizeAi(raw: unknown): AiResult {
  if (!raw || typeof raw !== "object") return { ...AI_OFF, forecasts: {} };
  const a = raw as Record<string, unknown>;
  const statusIn = String(a.status ?? "off");
  const known = statusIn === "ok" || statusIn === "off" || statusIn === "failed";
  const out: AiResult = {
    status: known ? (statusIn as AiResult["status"]) : "failed",
    summary: cleanText(a.summary),
    forecasts: {},
    model: cleanText(a.model, 40, false),
    generated_at: isoOrNull(a.generated_at),
    basis_at: isoOrNull(a.basis_at),
    target: cleanText(a.target, 40, false),
    error: cleanText(a.error, 80, false) || (known ? "" : "알 수 없는 상태"),
  };
  const fs = a.forecasts && typeof a.forecasts === "object" ? (a.forecasts as Record<string, unknown>) : {};
  for (const [key, v] of Object.entries(fs)) {
    if (!v || typeof v !== "object") continue;
    const f = v as Record<string, unknown>;
    const prob = finite(f.prob);
    const peak = finite(f.peak_pct);
    out.forecasts[key] = {
      prob: prob === null ? null : Math.min(1, Math.max(0, prob)),
      peak_pct: peak === null ? null : Math.max(0, peak),
      window: cleanText(f.window, WINDOW_HARD_CHARS, false),
      reason: cleanText(f.reason, REASON_HARD_CHARS),
    };
  }
  if (out.status === "ok" && !out.summary && !Object.keys(out.forecasts).length) {
    out.status = "failed";
    out.error = "빈 응답";
  }
  return out;
}
