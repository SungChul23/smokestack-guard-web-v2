// 정보가 부족할 때 말풍선 안에 띄우는 폼: 질문에서 읽은 값은 잠그고 빈 칸만 받는다(결정 2026-12-01).
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import InlineForm from "./InlineForm";

function setup(onRephrase = vi.fn()) {
  const onRun = vi.fn();
  render(<InlineForm card="value" args={{ scope: "stack_named", pollutant: "sox" }} missing={["name"]} picked={null} onRun={onRun} onRephrase={onRephrase} />);
  return { onRun, onRephrase, user: userEvent.setup() };
}

describe("InlineForm", () => {
  it("질문에서 읽은 값은 '고정'으로 보여 주기만 하고, 빈 칸만 입력칸이 있다", () => {
    setup();
    const locked = within(screen.getByRole("list", { name: "질문에서 읽은 값(고정)" }));
    expect(locked.getByText(/SOx/)).toBeInTheDocument();
    expect(locked.getAllByText("고정").length).toBeGreaterThanOrEqual(2); // 범위·물질
    expect(screen.queryByRole("radiogroup", { name: /물질/ })).toBeNull(); // 물질은 고를 수 없다
    expect(screen.getAllByRole("textbox")).toHaveLength(1); // 이름 칸 하나만
  });

  it("빈 칸이 비어 있으면 보내지 않고, 채우면 고정 값과 함께 계획을 보낸다", async () => {
    const { onRun, user } = setup();
    await user.click(screen.getByRole("button", { name: "보기" }));
    expect(onRun).not.toHaveBeenCalled();
    expect(screen.getByRole("alert")).toBeInTheDocument();
    await user.type(screen.getByRole("textbox"), "가나에너지 1번");
    await user.click(screen.getByRole("button", { name: "보기" }));
    expect(onRun).toHaveBeenCalledTimes(1);
    const plan = onRun.mock.calls[0][1];
    expect(plan.args).toMatchObject({ scope: "stack_named", name: "가나에너지 1번", pollutant: "sox" });
    expect(screen.getByRole("button", { name: "보냈습니다" })).toBeDisabled(); // 한 번만 보낸다
  });

  it("'다르게 묻기'는 값을 고치지 않고 원래 질문으로 돌아가게 한다", async () => {
    const { onRephrase, onRun, user } = setup();
    await user.click(screen.getByRole("button", { name: "다르게 묻기" }));
    expect(onRephrase).toHaveBeenCalledTimes(1);
    expect(onRun).not.toHaveBeenCalled();
  });

  it("모르는 카드면 아무것도 그리지 않는다", () => {
    const { container } = render(<InlineForm card="nope" args={{}} missing={[]} picked={null} onRun={vi.fn()} />);
    expect(container.innerHTML).toBe("");
  });
});
