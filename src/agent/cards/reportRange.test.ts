// 리포트 카드의 기간(결정 2026-12-01): 특정 날짜·기간 지정. 하루 중 시각은 굴뚝 하나·사업장 하나일 때만 고른다.
import { describe, expect, it } from "vitest";
import { cardById } from "./catalog";
import { buildPlan, initForm, setValue, visibleSlots } from "./plan";

const card = cardById("report")!;
const slots = (values: Record<string, string>) => {
  let form = initForm(card, null);
  for (const [k, v] of Object.entries(values)) form = setValue(form, k, v);
  return { form, names: visibleSlots(card, form.values).map((s) => s.slot) };
};

describe("리포트 카드 기간 칸", () => {
  it("특정 날짜를 고르면 날짜 칸만 나온다", () => {
    const { names } = slots({ kind: "date" });
    expect(names).toContain("date");
    expect(names).not.toContain("date_from");
    expect(names).not.toContain("time_from");
  });

  it("큰 범위(전국)의 기간 지정에는 시각 칸이 없다", () => {
    const { names } = slots({ kind: "range", scope: "national" });
    expect(names).toEqual(expect.arrayContaining(["date_from", "date_to"]));
    expect(names).not.toContain("time_from");
    expect(names).not.toContain("time_to");
  });

  it("굴뚝 하나·사업장 하나의 기간 지정에는 시각 칸이 있고, 기본은 하루 전체(00:00 ~ 24:00)다", () => {
    for (const scope of ["stack_named", "site_named"]) {
      const { form, names } = slots({ kind: "range", scope, name: "가나에너지 1번", date_from: "2026-11-11", date_to: "2026-11-12" });
      expect(names).toEqual(expect.arrayContaining(["time_from", "time_to"]));
      const plan = buildPlan(card, form, null);
      expect(plan.args).toMatchObject({ kind: "range", time_from: "00:00", time_to: "24:00", date_from: "2026-11-11" });
    }
  });

  it("시각은 30분 단위이고 끝 시각은 24:00까지 고를 수 있다", () => {
    const from = card.slots.find((s) => s.slot === "time_from")!;
    const to = card.slots.find((s) => s.slot === "time_to")!;
    expect(from.visibleWhen?.scope).not.toContain("national");
    expect(to.visibleWhen?.scope).not.toContain("region");
  });
});
