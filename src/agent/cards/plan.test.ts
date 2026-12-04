import { describe, expect, it } from "vitest";
import { CARDS, CATEGORIES, cardById, cardsOf } from "./catalog";
import { buildPlan, choicesOf, initForm, isVisible, setValue, summarize, validate, visibleSlots } from "./plan";

const card = (id: string) => cardById(id)!;
const picked = { siteId: "150179", stackCode: "1" };

describe("카탈로그", () => {
  it("대분류 5개(관제 업무 순서), 모든 카드는 대분류에 속하고 id가 겹치지 않는다", () => {
    expect(CATEGORIES.map((c) => c.id)).toEqual(["check", "stack", "data", "record", "rules"]);
    expect(new Set(CARDS.map((c) => c.id)).size).toBe(CARDS.length);
    for (const c of CARDS) expect(CATEGORIES.some((g) => g.id === c.category)).toBe(true);
    expect(CATEGORIES.every((g) => cardsOf(g.id).length > 0)).toBe(true);
  });

  it("카드가 쓰는 칸마다 기본값이 선택지 안에 있다", () => {
    for (const c of CARDS) {
      const form = initForm(c, picked);
      for (const cs of c.slots) {
        const choices = choicesOf(cs);
        const v = form.values[cs.slot];
        if (choices.length && v !== undefined) {
          const hit = choices.find((x) => x.id === v);
          expect(hit, `${c.id}.${cs.slot}=${String(v)}`).toBeTruthy();
          expect(hit?.ready, `${c.id}.${cs.slot} 기본값이 막힌 선택지`).not.toBe(false);
        }
      }
    }
  });

  it("처음 값으로 채운 폼은 (사람이 채울 칸이 없는 카드는) 바로 통과한다", () => {
    for (const id of ["attention", "rank", "gaps", "rules_quick"]) {
      const c = card(id);
      const form = initForm(c, picked);
      // 값이 비어 있는 필수 칸(이름 등)은 사람이 채워야 하므로, 보이는 필수 칸이 모두 채워졌을 때만 통과를 요구한다
      const missing = visibleSlots(c, form.values).filter((cs) => cs.required && form.values[cs.slot] === undefined);
      if (missing.length === 0) expect(validate(c, form, picked)).toEqual([]);
    }
  });
});

describe("폼 규칙", () => {
  it("범위가 '전국'이면 이름·지역 칸은 숨고, '지역'이면 지역 칸이 보인다", () => {
    const c = card("rank");
    let f = initForm(c, picked);
    const slots = () => visibleSlots(c, f.values).map((s) => s.slot);
    expect(slots()).not.toContain("region");
    expect(slots()).not.toContain("name");
    f = setValue(f, "scope", "region");
    expect(slots()).toContain("region");
    f = setValue(f, "scope", "site_named");
    expect(slots()).toContain("name");
  });

  it("지도에서 고른 것이 없으면 '선택한 굴뚝'이 처음 값이 아니라 '이름으로'가 된다", () => {
    expect(initForm(card("value"), null).values.scope).toBe("stack_named");
    expect(initForm(card("value"), picked).values.scope).toBe("stack_selected");
    expect(initForm(card("value"), picked).sources.scope).toBe("screen");
    expect(initForm(card("value"), null).sources.scope).toBe("default");
  });

  it("기본이 전국인 카드도 지도에서 고른 것이 있으면 그 범위로 열린다(서랍에서 열었는데 전국으로 고정되지 않게)", () => {
    const site = { siteId: "s1", stackCode: null };
    expect(initForm(card("attention"), site).values.scope).toBe("site_selected"); // 사업장만 고름
    expect(initForm(card("attention"), site).sources.scope).toBe("screen");
    expect(initForm(card("attention"), picked).values.scope).toBe("site_selected"); // 굴뚝을 골랐지만 이 카드는 사업장 범위까지만 받는다
    expect(initForm(card("exceed"), picked).values.scope).toBe("stack_selected"); // 굴뚝 범위를 받는 카드는 굴뚝으로
    expect(initForm(card("attention"), null).values.scope).toBe("national"); // 고른 것이 없으면 전국 그대로
    expect(card("attention").slots.find((s) => s.slot === "scope")?.only).toContain("national"); // 전국은 선택지에 남는다
  });

  it("'선택한 굴뚝'을 골랐는데 선택이 없으면 막는다", () => {
    let f = initForm(card("value"), null);
    f = setValue(f, "scope", "stack_selected");
    expect(validate(card("value"), f, null).some((m) => m.includes("지도에서 굴뚝을 먼저 선택"))).toBe(true);
  });

  it("필수 칸이 비어 있으면 어느 칸인지 알려 준다", () => {
    const f = initForm(card("value"), null); // 이름으로 찾기인데 이름이 비어 있다
    expect(validate(card("value"), f, null).some((m) => m.startsWith("이름"))).toBe(true);
  });

  it("막힌 선택지(자료 준비 중인 물질)는 고를 수 없다", () => {
    let f = initForm(card("rank"), null);
    f = setValue(f, "pollutant", "dust");
    expect(validate(card("rank"), f, null).some((m) => m.includes("자료 준비 중"))).toBe(true);
  });

  it("예측 카드는 NOx·SOx만 고를 수 있다(다른 물질은 선택지에 없다)", () => {
    const cs = card("forecast").slots.find((s) => s.slot === "pollutant")!;
    expect(choicesOf(cs).map((c) => c.id)).toEqual(["nox", "sox"]);
  });

  it("법령 카드는 물질 7종을 모두 고를 수 있다", () => {
    const cs = card("limits").slots.find((s) => s.slot === "pollutant")!;
    expect(choicesOf(cs).every((c) => c.ready !== false)).toBe(true);
    expect(choicesOf(cs)).toHaveLength(7);
  });

  it("숫자 칸의 범위를 검사한다(순위 개수 1~40)", () => {
    let f = initForm(card("rank"), null);
    f = setValue(f, "top_n", 41);
    expect(validate(card("rank"), f, null).some((m) => m.includes("1~40"))).toBe(true);
    f = setValue(f, "top_n", 40);
    expect(validate(card("rank"), f, null)).toEqual([]);
  });

  it("값 사이의 관계: 최신 값은 기간이 '지금'일 때만", () => {
    let f = initForm(card("value"), picked);
    f = setValue(f, "period", "yesterday");
    expect(validate(card("value"), f, picked).some((m) => m.includes("최신 값"))).toBe(true);
    f = setValue(f, "measure", "mean");
    expect(validate(card("value"), f, picked)).toEqual([]);
  });

  it("기간이 '날짜 지정'이면 날짜 칸이 보이고 필수다", () => {
    let f = initForm(card("rank"), null);
    f = setValue(f, "period", "date");
    expect(isVisible(card("rank").slots.find((s) => s.slot === "date")!, f.values)).toBe(true);
    expect(validate(card("rank"), f, null).some((m) => m.startsWith("날짜"))).toBe(true);
    f = setValue(f, "date", "2026-11-11");
    expect(validate(card("rank"), f, null)).toEqual([]);
  });

  it("비교 카드: 기간끼리/대상끼리에 따라 보이는 칸이 바뀐다", () => {
    const c = card("compare");
    let f = initForm(c, picked);
    expect(visibleSlots(c, f.values).map((s) => s.slot)).toContain("period_a");
    f = setValue(f, "compare_by", "target");
    const names = visibleSlots(c, f.values).map((s) => s.slot);
    expect(names).toContain("name_b");
    expect(names).not.toContain("period_a");
  });
});

describe("요청 계획", () => {
  it("보이는 칸만 계획에 담고, 칸마다 출처를 적는다", () => {
    const c = card("rank");
    let f = initForm(c, null);
    f = setValue(f, "pollutant", "sox");
    const plan = buildPlan(c, f, null);
    expect(plan.card).toBe("rank");
    expect(plan.args).toMatchObject({ scope: "national", pollutant: "sox", period: "yesterday", measure: "max", direction: "high", top_n: 5 });
    expect(plan.args.region).toBeUndefined();
    expect(plan.sources.pollutant).toBe("user");
    expect(plan.sources.period).toBe("default");
  });

  it("지도에서 고른 굴뚝은 이름이 아니라 식별자로 싣는다", () => {
    const c = card("value");
    const f = initForm(c, picked);
    const plan = buildPlan(c, f, picked);
    expect(plan.args.scope).toBe("stack_selected");
    expect(plan.args.target).toBe("150179:1");
    expect(plan.sources.scope).toBe("screen");
  });

  it("준비 중인 카드는 무엇을 기다리는지 계획에 남긴다", () => {
    const plan = buildPlan(card("trust"), initForm(card("trust"), picked), picked); // alert_cause·forecast는 spec 324에서 연결됨
    expect(plan.readiness).toBe("waiting");
    expect(plan.waitFor).toContain("C");
  });

  it("요약 문장은 기본값과 화면 선택을 밝힌다", () => {
    const c = card("rank");
    const plan = buildPlan(c, initForm(c, null), null);
    const text = summarize(c, plan);
    expect(text).toContain("순위");
    expect(text).toContain("전국(기본값)");
    expect(text).toContain("질소산화물(NOx)(기본값)");
    const v = card("value");
    expect(summarize(v, buildPlan(v, initForm(v, picked), picked))).toContain("선택한 굴뚝(화면 선택)");
  });
});

describe("첫 화면 카드 후보·서랍 카드", () => {
  it("모든 후보와 서랍 카드가 존재하는 카드를 가리키고, 지도 선택이 있으면 검증을 통과한다", async () => {
    const { DRAWER_CARDS, STARTERS } = await import("./catalog");
    const { planFromPreset } = await import("./plan");
    for (const p of [...STARTERS, ...Object.values(DRAWER_CARDS)]) {
      if (!p) continue;
      const made = planFromPreset(p, picked);
      expect("error" in made, `${p.id}: ${"error" in made ? made.error : ""}`).toBe(false);
      if ("plan" in made) expect(made.plan.card).toBe(p.card);
    }
  });

  it("굴뚝을 고른 상황의 후보는 선택이 없으면 이유를 돌려준다", async () => {
    const { STARTERS } = await import("./catalog");
    const { planFromPreset } = await import("./plan");
    const needs = STARTERS.filter((p) => p.when?.picked === true && String(p.args.scope).endsWith("_selected"));
    expect(needs.length).toBeGreaterThan(0);
    for (const p of needs) expect("error" in planFromPreset(p, null)).toBe(true);
  });

  it("후보의 칸 값은 출처가 '바로 보기'다", async () => {
    const { STARTERS } = await import("./catalog");
    const { planFromPreset } = await import("./plan");
    const made = planFromPreset(STARTERS.find((p) => p.id === "s_exceed_now")!, null);
    expect("plan" in made && made.plan.sources.condition).toBe("preset");
    expect("plan" in made && made.plan.args).toMatchObject({ scope: "national", condition: "exceed", period: "latest" });
  });
});

describe("planFromServer(꼬리물기 계획)", () => {
  it("서버가 만든 칸을 그대로 쓰고 지도 선택으로 대상을 바꾸지 않는다", async () => {
    const { planFromServer } = await import("./plan");
    const plan = planFromServer({ card: "trend", args: { scope: "stack_selected", target: "S9:3", period: "h24" } });
    expect(plan?.args).toEqual({ scope: "stack_selected", target: "S9:3", period: "h24" });
    expect(plan?.engine).toBe("db");
    expect(planFromServer({ card: "nope", args: {} })).toBeNull();
  });
});

describe("prefillForm(에이전트가 채운 칸)", () => {
  it("이 카드에 있는 칸만 넣고 출처를 모델로 표시하며, 빈 값·모르는 칸은 버린다", async () => {
    const { prefillForm } = await import("./plan");
    const made = prefillForm("rank", null, { pollutant: "sox", top_n: 3, direction: "", foo: "x", scope: "region", region: "경기" });
    expect(made).not.toBeNull();
    const f = made!.form;
    expect(f.values).toMatchObject({ pollutant: "sox", top_n: 3, scope: "region", region: "경기" });
    expect(f.values.foo).toBeUndefined();
    expect(f.values.direction).toBe("high"); // 빈 값은 카드의 기본값 그대로
    expect(f.sources.pollutant).toBe("model");
    expect(f.sources.direction).toBe("default");
  });

  it("예전 카드 id(모델 도구 이름)도 받아 새 카드와 그 칸 값으로 연다", async () => {
    const { prefillForm } = await import("./plan");
    const margin = prefillForm("margin", picked, { pollutant: "sox" });
    expect(margin?.card.id).toBe("value");
    expect(margin?.form.values).toMatchObject({ measure: "margin", pollutant: "sox" });
    expect(prefillForm("favorites", null, {})?.form.values.scope).toBe("favorites");
    expect(prefillForm("no_such_card", null, {})).toBeNull();
  });
});
