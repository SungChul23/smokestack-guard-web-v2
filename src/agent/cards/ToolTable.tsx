// 도구 결과(columns·rows)를 표로 그린다. 값은 도구가 계산한 그대로 보여 주고, 화면은 모양만 맞춘다.
import styles from "./ToolTable.module.css";

export interface ToolColumn { key: string; label: string; unit?: string }
export interface ToolResultView {
  tool: string;
  status: "ok" | "empty" | "needs_input" | "error" | "unsupported";
  title: string;
  columns: ToolColumn[];
  rows: Record<string, unknown>[];
  summary: Record<string, unknown>;
  meta: { as_of?: string | null; period_label?: string | null; start?: string | null; end?: string | null };
  notices: string[];
  needs?: { slot: string; message: string; options: { id: string; label: string }[] } | null;
}

const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/;

/** 시각(ISO)은 "11-11 12:30", 숫자는 천 단위 쉼표, 없으면 "-" */
export function cell(v: unknown, unit?: string): string {
  if (v === null || v === undefined || v === "") return "-";
  if (typeof v === "string" && ISO.test(v)) return `${v.slice(5, 10)} ${v.slice(11, 16)}`;
  if (typeof v === "number") return `${v.toLocaleString("ko-KR", { maximumFractionDigits: 2 })}${unit === "%" ? "%" : ""}`;
  return String(v);
}

export default function ToolTable({ result }: { result: ToolResultView }) {
  if (!result.rows.length || !result.columns.length) return null;
  return (
    <div className={styles.wrap}>
      <table className={styles.table} aria-label={result.title || "결과 표"}>
        <caption className={styles.caption}>{result.title}</caption>
        <thead>
          <tr>
            {result.columns.map((c) => (
              <th key={c.key} scope="col">
                {c.label}
                {c.unit && c.unit !== "%" ? <small> ({c.unit})</small> : null}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {result.rows.map((r, i) => (
            <tr key={i}>
              {result.columns.map((c) => (
                <td key={c.key} data-num={typeof r[c.key] === "number" || undefined}>{cell(r[c.key], c.unit)}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
