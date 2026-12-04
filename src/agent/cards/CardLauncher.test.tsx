import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { act } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { showCards } from "../chatStore";
import CardLauncher from "./CardLauncher";

const picked = { siteId: "150179", stackCode: "1" };

function setup(p: typeof picked | null = null) {
  const onRun = vi.fn();
  render(<CardLauncher picked={p} onRun={onRun} />);
  return { onRun, user: userEvent.setup() };
}

/** 도움말 시트에서 대분류 줄의 예시 카드를 누른다(처음 3장에 없으면 '더 보기') */
async function openCard(user: ReturnType<typeof userEvent.setup>, cat: string, card: RegExp) {
  const row = within(screen.getByRole("group", { name: `${cat} 예시` }));
  if (!row.queryByRole("button", { name: card })) await user.click(row.getByRole("button", { name: /^더 보기/ }));
  await user.click(within(screen.getByRole("group", { name: `${cat} 예시` })).getByRole("button", { name: card }));
}

describe("도움말 시트('?')", () => {
  it("평소에는 없고, 열면 대분류 5줄에 '언제 쓰나'와 예시 카드가 있으며 닫을 수 있다", async () => {
    const { user } = setup();
    expect(screen.queryByRole("dialog", { name: "무엇을 물어볼 수 있나요" })).toBeNull();
    act(() => showCards(true));
    const list = within(screen.getByRole("list", { name: "대분류" }));
    for (const name of ["점검", "굴뚝·사업장", "자료 상태", "이력·보고", "규정·용어"]) {
      const row = within(screen.getByRole("group", { name: `${name} 예시` }));
      expect(list.getByText(name)).toBeInTheDocument();
      expect(row.getAllByRole("button").length).toBeGreaterThanOrEqual(2);
    }
    await user.click(screen.getByRole("button", { name: "도움말 닫기" }));
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});

describe("CardLauncher(도움말 시트 안의 폼)", () => {
  beforeEach(() => { act(() => showCards(true)); });

  it("예시 줄은 준비된 카드 3장까지 보이고 '더 보기'로 나머지를 편다", async () => {
    const { user } = setup();
    const row = within(screen.getByRole("group", { name: "점검 예시" }));
    expect(row.queryByRole("button", { name: /^순위/ })).toBeNull();
    await user.click(row.getByRole("button", { name: /^더 보기/ }));
    expect(within(screen.getByRole("group", { name: "점검 예시" })).getByRole("button", { name: /^순위/ })).toBeInTheDocument();
  });

  it("카드를 누르면 폼이 열리고 기본값에 '기본값' 표시가 붙는다", async () => {
    const { user } = setup();
    await openCard(user, "점검", /^순위/);
    const form = screen.getByRole("form", { name: "순위 폼" });
    expect(within(form).getByRole("radio", { name: "전국" })).toHaveAttribute("aria-checked", "true");
    expect(within(form).getAllByText("기본값").length).toBeGreaterThan(0);
  });

  it("값을 바꿔 '보기'를 누르면 요약과 계획을 넘기고 시트가 닫힌다", async () => {
    const { user, onRun } = setup();
    await openCard(user, "점검", /^순위/);
    const form = screen.getByRole("form", { name: "순위 폼" });
    await user.click(within(form).getByRole("radio", { name: "황산화물(SOx)" }));
    await user.click(within(form).getByRole("button", { name: "보기" }));
    expect(onRun).toHaveBeenCalledTimes(1);
    const [summary, plan] = onRun.mock.calls[0];
    expect(summary).toContain("SOx");
    expect(plan.args.pollutant).toBe("sox");
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("자료가 없는 물질은 보이되 고를 수 없다", async () => {
    const { user } = setup();
    await openCard(user, "점검", /^순위/);
    const dust = screen.getByRole("radio", { name: /먼지/ });
    expect(dust).toBeDisabled();
    expect(dust).toHaveAttribute("title", "자료 준비 중");
  });

  it("필수 칸이 비면 실행하지 않고 이유를 알려 준다", async () => {
    const { user, onRun } = setup(); // 지도 선택 없음 → '굴뚝 이름으로'인데 이름이 비어 있다
    await openCard(user, "굴뚝·사업장", /^값·시점/);
    await user.click(screen.getByRole("button", { name: "보기" }));
    expect(onRun).not.toHaveBeenCalled();
    expect(screen.getByRole("alert")).toHaveTextContent("이름");
  });

  it("지도에서 굴뚝을 고른 상태면 '선택한 굴뚝'이 처음 값이고 '화면 선택'이 표시된다", async () => {
    const { user, onRun } = setup(picked);
    await openCard(user, "굴뚝·사업장", /^값·시점/);
    expect(screen.getByRole("radio", { name: "선택한 굴뚝" })).toHaveAttribute("aria-checked", "true");
    expect(screen.getByText("화면 선택")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "보기" }));
    expect(onRun.mock.calls[0][1].args.target).toBe("150179:1");
  });

  it("준비 중인 카드는 이유를 보여 주고 요청 계획은 만들 수 있다", async () => {
    const { user, onRun } = setup(picked);
    await openCard(user, "점검", /^수집 상태/); // 경고 원인·곧 넘을 곳은 spec 324에서 연결됨
    expect(screen.getByText(/B 수집 실행 기록가 오면 실행됩니다/)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "요청 만들기" }));
    expect(onRun.mock.calls[0][1].readiness).toBe("waiting");
  });

  it("문서 검색 뒤 AI가 요약하는 카드에만 'AI 요약' 표시가 붙는다", () => {
    setup();
    const row = within(screen.getByRole("group", { name: "규정·용어 예시" }));
    expect(within(row.getByRole("button", { name: /^배출허용기준/ })).getByText("AI 요약")).toBeInTheDocument();
    expect(within(row.getByRole("button", { name: /^규정 바로 보기/ })).queryByText("AI 요약")).toBeNull(); // 정리해 둔 답(모델 없음)
  });

  it("폼에서 '목록'으로 돌아갈 수 있다", async () => {
    const { user } = setup();
    await openCard(user, "규정·용어", /^배출허용기준/);
    expect(screen.getByRole("form", { name: "배출허용기준 폼" })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: /목록/ }));
    expect(screen.queryByRole("form")).toBeNull();
    expect(screen.getByRole("list", { name: "대분류" })).toBeInTheDocument();
  });
});

describe("꼬리물기 '조건 바꾸기'(다른 굴뚝 대상)", () => {
  it("요청의 대상(target)을 '선택한 굴뚝'으로 쓰고, 지도에서 고른 굴뚝으로 바꾸지 않는다", async () => {
    const { openForm } = await import("../chatStore");
    const onRun = vi.fn();
    render(<CardLauncher picked={picked} onRun={onRun} />);
    act(() => { openForm("trend", { scope: "stack_selected", target: "S9:3", period: "h24" }); });
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "보기" }));
    expect(onRun.mock.calls[0][1].args).toMatchObject({ scope: "stack_selected", target: "S9:3", period: "h24" });
  });
});

describe("에이전트가 폼으로 받겠다고 할 때", () => {
  it("그 카드를 채워서 열고, 채운 칸에 '에이전트가 채움'을 표시한다", async () => {
    const { act } = await import("@testing-library/react");
    const { openForm } = await import("../chatStore");
    render(<CardLauncher picked={null} onRun={() => {}} />);
    act(() => { openForm("rank", { pollutant: "sox", top_n: 3 }); });
    expect(await screen.findByRole("form", { name: "순위 폼" })).toBeInTheDocument();
    expect((screen.getByLabelText(/몇 곳/) as HTMLInputElement).value).toBe("3");
    expect(screen.getAllByText("에이전트가 채움").length).toBeGreaterThanOrEqual(2);
  });
});
