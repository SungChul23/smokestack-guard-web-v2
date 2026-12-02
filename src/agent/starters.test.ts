// 첫 화면 카드 3장 고르기와 숫자(카드노출_추천방향 2장): 숫자는 카드가 실행될 때와 같은 정의로 센다.
import { describe, expect, it } from "vitest";
import type { DayData } from "../data/model";
import { chooseStarters, countNow, latestNoxRatio, stackStateOf, type Scene } from "./starters";

const H = 30 * 60 * 1000;
const times = Array.from({ length: 50 }, (_, i) => 1_700_000_000_000 + i * H); // 25시간
const series = (nox: (string | null)[], limit = "50", sox: (string | null)[] = []) => ({
  nox: [...Array(50 - nox.length).fill(null), ...nox],
  sox: [...Array(50 - sox.length).fill(null), ...sox],
  noxLimit: limit,
  soxLimit: "100",
});
const day: DayData = {
  times,
  stacks: {
    "A:1": series(["60"]), // 120% 초과
    "A:2": series(["46", "점검중"]), // 마지막 숫자 46 → 92% 근접(문구 칸은 건너뛴다)
    "B:1": series(["20"]), // 40%
    "C:1": series([]), // 값 없음
    "D:1": { ...series([]), nox: ["70", ...Array(49).fill(null)] }, // 24시간보다 오래된 값만 → 세지 않는다
  },
};

describe("숫자: 굴뚝별 최근 24시간 안 마지막 NOx 값의 기준 대비", () => {
  it("문구 칸은 건너뛰고 24시간보다 오래된 값은 쓰지 않는다", () => {
    expect(latestNoxRatio(day, "A:2")).toBeCloseTo(92);
    expect(latestNoxRatio(day, "D:1")).toBeNull();
    expect(latestNoxRatio(day, "없음")).toBeNull();
  });

  it("초과 ≥100%, 근접 90~100% 미만(서버 attention period=latest와 같은 정의)", () => {
    expect(countNow(day)).toEqual({ exceed: 1, near: 1 });
  });
});

describe("고른 굴뚝의 상태", () => {
  it("90% 이상 high · 최근 값 없음 missing · 그 밖 normal · 고르지 않았으면 null", () => {
    expect(stackStateOf(day, "A:1")).toBe("high");
    expect(stackStateOf(day, "C:1")).toBe("missing");
    expect(stackStateOf(day, "B:1")).toBe("normal");
    expect(stackStateOf(day, null)).toBeNull();
  });
});

const scene = (s: Partial<Scene> = {}): Scene => ({ pickedState: null, counts: null, hasFavorites: false, ...s });
const ids = (s: Scene, hour = 14) => chooseStarters(s, hour).map((x) => x.def.id);

describe("첫 화면 카드 고르기", () => {
  it("한 화면에 3장, 같은 group(지금 초과·근접)은 한 장만", () => {
    expect(ids(scene())).toEqual(["s_exceed_now", "s_missing", "s_rank_yday"]);
  });

  it("아침(06~10시)에는 밤사이 바뀐 곳이 먼저(즐겨찾기가 있을 때만)", () => {
    expect(ids(scene({ hasFavorites: true }), 8)).toEqual(["s_overnight", "s_exceed_now", "s_missing"]);
    expect(ids(scene({ hasFavorites: false }), 8)).toEqual(["s_exceed_now", "s_missing", "s_rank_yday"]);
    expect(ids(scene({ hasFavorites: true }), 14)).toEqual(["s_exceed_now", "s_missing", "s_fav_signal"]);
  });

  it("숫자가 0이면 그 카드를 빼고 같은 group의 다음 후보를 올린다", () => {
    const picked = chooseStarters(scene({ counts: { exceed: 0, near: 2 } }), 14);
    expect(picked.map((x) => [x.def.id, x.count])).toEqual([["s_near_now", 2], ["s_missing", null], ["s_rank_yday", null]]);
    expect(ids(scene({ counts: { exceed: 0, near: 0 } }))).toEqual(["s_missing", "s_rank_yday", "s_exceed_month"]);
  });

  it("굴뚝을 고르면 상태별 카드, 서랍 카드와 같은 카드는 빼고 다음 후보로 채운다", () => {
    expect(ids(scene({ pickedState: "high" }))).toEqual(["p_margin", "p_exceed_month", "p_summary"]);
    expect(ids(scene({ pickedState: "missing" }))).toEqual(["p_gaps", "p_device", "p_summary"]);
    expect(ids(scene({ pickedState: "normal" }))).toEqual(["p_trend", "p_compare", "p_region"]);
  });
});
