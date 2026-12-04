// 카드 → 요청 계획 계약: "준비됨" 카드마다 화면이 실제로 보낼 계획(card + args)을 서버 시험과 나눠 쓴다.
// 서버는 다른 저장소(smokestack-guard)에 있다: 이 파일(card_plans.json)을 그쪽 services/dashboard-agent/tests/fixtures/에 복사하면
// 서버 시험(test_card_plans.py)이 모든 카드를 그대로 실행한다. 두 파일은 내용이 같아야 한다.
// 카드·칸을 바꾸면 UPDATE_CARD_PLANS=1 bun run test planContract 로 다시 만들고 서버 저장소에도 복사한다(바뀐 내용은 리뷰에서 본다).
// 이 프로젝트에는 node 타입이 없다: 읽기는 Vite의 ?raw로 하고, 갱신할 때만 node:fs를 동적으로 불러 쓴다.
import { describe, expect, it } from "vitest";
import fixtureRaw from "./card_plans.json?raw";
import { CARDS } from "./catalog";
import { buildPlan, initForm } from "./plan";

const FIXTURE_PATH = "src/agent/cards/card_plans.json"; // 갱신은 저장소 루트에서 실행한다(루트 기준 경로)
const UPDATE = (globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env?.UPDATE_CARD_PLANS === "1";
const PICKED = { siteId: "S1", stackCode: "1" }; // 서버 시험 자료의 사업장·굴뚝

// 시험 자료에 맞춘 예시 입력(사용자가 직접 입력하는 칸)
const SAMPLE: Record<string, string> = { name: "가나에너지 1번", region: "경기", query: "가나", ref: "별표 8", date: "2026-11-11" };

function plans() {
  return CARDS.filter((c) => c.readiness === "ready").map((card) => {
    const form = initForm(card, PICKED);
    for (const cs of card.slots) {
      if (cs.required && form.values[cs.slot] === undefined && SAMPLE[cs.slot]) form.values[cs.slot] = SAMPLE[cs.slot];
    }
    if (form.values.scope === "stack_named" || form.values.scope === "site_named") form.values.name ??= SAMPLE.name;
    if (form.values.scope === "region") form.values.region ??= SAMPLE.region;
    const p = buildPlan(card, form, PICKED);
    return { card: p.card, version: p.version, args: p.args };
  });
}

describe("카드 → 요청 계획 계약", () => {
  it("준비됨 카드의 계획이 서버 시험용 파일과 같다", async () => {
    const now = plans();
    if (UPDATE) {
      const fs = (await import("node:fs")) as unknown as { writeFileSync(path: string, data: string, encoding: string): void };
      fs.writeFileSync(FIXTURE_PATH, JSON.stringify(now, null, 2) + "\n", "utf8");
      return; // 갱신한 실행은 방금 쓴 것과 같으므로 비교를 건너뛴다
    }
    expect(JSON.parse(fixtureRaw)).toEqual(now);
  });

  it("준비됨 카드가 하나 이상이고 이름이 겹치지 않는다", () => {
    const ids = plans().map((p) => p.card);
    expect(ids.length).toBeGreaterThan(20);
    expect(new Set(ids).size).toBe(ids.length);
  });
});
