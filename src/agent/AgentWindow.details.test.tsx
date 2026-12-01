// 운영 요약 리포트: 내려받기 전에는 짧은 요약만 펼쳐 두고, 섹션 전체 문장과 표는 '자세히 보기'로 접는다(결정 2026-12-01).
import { act, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import AgentWindow from "./AgentWindow";
import { useChat } from "./chatStore";
import type { ToolResultView } from "./cards/ToolTable";

const RESULT: ToolResultView = {
  tool: "period_report",
  status: "ok",
  title: "전국 운영 요약 리포트",
  columns: [{ key: "subject", label: "굴뚝(사업장·번호)" }, { key: "nox_max", label: "NOx 최고값", unit: "ppm" }],
  rows: [{ subject: "가나에너지(주) 굴뚝 1", nox_max: 60 }],
  summary: {},
  meta: { as_of: "2026-11-12T11:30", period_label: "2026-11-11 하루" },
  notices: [],
};

afterEach(() => act(() => useChat.setState({ messages: [] })));

describe("리포트의 '자세히 보기'", () => {
  it("짧은 요약은 펼쳐 두고, 섹션 문장과 표는 접힌 상자 안에 둔다", () => {
    act(() =>
      useChat.setState({
        messages: [{ id: 1, who: "agent", text: "2026-11-11 하루 전국 굴뚝 5곳: 기준 초과 1곳(가나에너지(주) 굴뚝 1).", result: RESULT, details: ["정상 수신률은 NOx 57.9%, SOx 60.0%이고…", "참고용이며 법적 효력이 없습니다."] }],
      }),
    );
    render(<AgentWindow onClose={() => {}} mascotOn={false} onMascotChange={() => {}} />);
    expect(screen.getByText(/기준 초과 1곳/)).toBeTruthy();
    const box = screen.getByText("자세히 보기").closest("details");
    expect(box).toBeTruthy();
    expect(box?.open).toBe(false); // 처음에는 접혀 있다
    expect(box?.textContent).toContain("정상 수신률은 NOx 57.9%");
    expect(box?.querySelector("table")).toBeTruthy(); // 표도 접힌 상자 안에 있다
  });

  it("운영 요약 리포트에는 CSV·PDF 받기 버튼이 있고 다른 카드에는 없다", () => {
    act(() => useChat.setState({ messages: [{ id: 3, who: "agent", text: "요약", result: RESULT, details: ["자세히"] }, { id: 4, who: "agent", text: "다른 카드", result: { ...RESULT, tool: "signal" } }] }));
    render(<AgentWindow onClose={() => {}} mascotOn={false} onMascotChange={() => {}} />);
    expect(screen.getAllByRole("button", { name: "CSV로 받기" })).toHaveLength(1);
    expect(screen.getAllByRole("button", { name: "PDF로 받기" })).toHaveLength(1);
  });

  it("다른 카드 결과는 표를 그대로 보여 주고 접지 않는다", () => {
    act(() => useChat.setState({ messages: [{ id: 2, who: "agent", text: "조회했습니다.", result: { ...RESULT, tool: "signal" } }] }));
    render(<AgentWindow onClose={() => {}} mascotOn={false} onMascotChange={() => {}} />);
    expect(screen.queryByText("자세히 보기")).toBeNull();
    expect(document.querySelector("table")).toBeTruthy();
  });
});
