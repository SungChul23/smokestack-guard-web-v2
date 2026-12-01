import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import ToolTable, { cell, type ToolResultView } from "./ToolTable";

const base: ToolResultView = {
  tool: "rank_stacks", status: "ok", title: "전국 NOx 최댓값 순위", summary: {}, meta: {}, notices: [],
  columns: [{ key: "rank", label: "순위" }, { key: "subject", label: "굴뚝" }, { key: "score", label: "최댓값", unit: "ppm" }, { key: "at", label: "시각" }],
  rows: [{ rank: 1, subject: "가나에너지 굴뚝 1", score: 1911.71, at: "2026-11-11T03:30" }, { rank: 2, subject: "다라화학 굴뚝 1", score: null, at: null }],
};

describe("ToolTable", () => {
  it("열 제목·값을 그리고, 단위는 제목에, 숫자는 천 단위 쉼표로 보여 준다", () => {
    render(<ToolTable result={base} />);
    expect(screen.getByRole("table", { name: "전국 NOx 최댓값 순위" })).toBeInTheDocument();
    expect(screen.getByRole("columnheader", { name: /최댓값 \(ppm\)/ })).toBeInTheDocument();
    expect(screen.getByText("1,911.71")).toBeInTheDocument();
    expect(screen.getByText("11-11 03:30")).toBeInTheDocument();
  });

  it("값이 없으면 0이 아니라 '-'로 보인다", () => {
    render(<ToolTable result={base} />);
    expect(screen.getAllByText("-").length).toBeGreaterThanOrEqual(2);
  });

  it("행이 없으면 아무것도 그리지 않는다", () => {
    const { container } = render(<ToolTable result={{ ...base, rows: [] }} />);
    expect(container).toBeEmptyDOMElement();
  });

  it("cell: 비율은 %, 문자열은 그대로", () => {
    expect(cell(72.5, "%")).toBe("72.5%");
    expect(cell("점검중")).toBe("점검중");
    expect(cell(undefined)).toBe("-");
    expect(cell(0)).toBe("0");
  });
});
