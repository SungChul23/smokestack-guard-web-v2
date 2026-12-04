// 서랍의 '이 굴뚝으로 묻기'로 열면 입력칸에 굴뚝 이름을 회색 제안으로 보인다(spec 325, 2026-12-04).
// 에이전트는 화면 선택을 모른다: Tab·→·'넣기' 버튼으로 받아들인 이름만 질문 글로 간다. 제안은 첫 질문까지만.
import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import AgentWindow, { type AgentSiteContext } from "./AgentWindow";
import { useChat } from "./chatStore";

const ctx = (askNonce?: number): AgentSiteContext => ({ siteId: "S1", siteName: "가나에너지(주)", stackCode: "1", summary: "굴뚝 1", askNonce });
const input = () => screen.getByLabelText("질문 입력") as HTMLTextAreaElement;

afterEach(() => act(() => useChat.setState({ messages: [] })));

describe("서랍에서 연 굴뚝 이름 제안", () => {
  it("버튼으로 열었을 때만 회색 제안이 보이고, Tab으로 받아들이면 글자가 된다", () => {
    const { rerender } = render(<AgentWindow onClose={() => {}} mascotOn={false} onMascotChange={() => {}} siteContext={ctx()} />);
    expect(input().placeholder).not.toContain("가나에너지"); // 사업장을 고르기만 해서는 뜨지 않는다
    rerender(<AgentWindow onClose={() => {}} mascotOn={false} onMascotChange={() => {}} siteContext={ctx(1)} />);
    expect(input().placeholder).toBe("가나에너지(주) 굴뚝 1 … (Tab으로 넣기)");
    expect(input().value).toBe(""); // 받아들이기 전에는 질문에 들어가지 않는다
    fireEvent.keyDown(input(), { key: "Tab" });
    expect(input().value).toBe("가나에너지(주) 굴뚝 1 ");
    expect(screen.queryByRole("button", { name: /넣기$/ })).toBeNull();
  });

  it("'넣기' 버튼(휴대폰)으로도 받아들이고, 다른 글자를 치면 제안 버튼이 사라진다", () => {
    render(<AgentWindow onClose={() => {}} mascotOn={false} onMascotChange={() => {}} siteContext={ctx(2)} />);
    fireEvent.change(input(), { target: { value: "어제 순위" } });
    expect(screen.queryByRole("button", { name: "가나에너지(주) 굴뚝 1 넣기" })).toBeNull();
    fireEvent.change(input(), { target: { value: "" } });
    fireEvent.click(screen.getByRole("button", { name: "가나에너지(주) 굴뚝 1 넣기" }));
    expect(input().value).toBe("가나에너지(주) 굴뚝 1 ");
  });
});
