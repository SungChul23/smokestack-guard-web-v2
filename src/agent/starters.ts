// 채팅 첫 화면 카드 3장 고르기(카드노출_추천방향 2장)와 그 숫자. 모델·추가 조회 없이 지도가 이미 가진 자료로 정한다.
// - 숫자는 카드가 실행될 때와 같은 정의로 센다: 굴뚝마다 최근 24시간 안 마지막 NOx 값의 기준 대비(서버 attention period=latest).
//   초과 ≥100%, 근접 90%~100% 미만. 같은 정의로 셀 수 없는 카드(미수신 등)에는 숫자를 붙이지 않는다.
// - 고른 굴뚝의 상태: high(기준 90% 이상) · missing(최근 3시간 값 없음) · normal. 지도·서랍과 같은 최근 값(latestRatio)으로 본다.
import { create } from "zustand";
import { latestRatio } from "../dashboard/notices";
import { ratioOf, type DayData } from "../data/model";
import { DRAWER_CARDS, STARTERS, type PresetDef } from "./cards/catalog";

export type StackState = "high" | "missing" | "normal";
export interface NowCounts { exceed: number; near: number }

const DAY_MS = 24 * 60 * 60 * 1000;

/** 굴뚝의 최근 24시간 안 마지막 NOx 값의 기준 대비(%). 값이 없으면 null */
export function latestNoxRatio(day: DayData, stackKey: string): number | null {
  const s = day.stacks[stackKey];
  const last = day.times.length - 1;
  if (!s || last < 0) return null;
  for (let i = last; i >= 0 && day.times[last] - day.times[i] < DAY_MS; i--) {
    const r = ratioOf(s.nox[i] ?? null, s.noxLimit);
    if (r !== null) return r;
  }
  return null;
}

/** 전국 지금 초과·근접 굴뚝 수(카드 '지금 초과'·'기준 90% 이상'이 실행되는 정의와 같다) */
export function countNow(day: DayData): NowCounts {
  const out = { exceed: 0, near: 0 };
  for (const key of Object.keys(day.stacks)) {
    const r = latestNoxRatio(day, key);
    if (r === null) continue;
    if (r >= 100) out.exceed++;
    else if (r >= 90) out.near++;
  }
  return out;
}

/** 고른 굴뚝의 상태(지도·서랍과 같은 최근 값) */
export function stackStateOf(day: DayData, stackKey: string | null | undefined): StackState | null {
  if (!stackKey) return null;
  const r = latestRatio(day, stackKey);
  if (r === null) return "missing";
  return r >= 90 ? "high" : "normal";
}

/** 서랍이 보여 줄 카드 1장(정상이면 없음) */
export const drawerCardOf = (state: StackState | null): PresetDef | null => (state && state !== "normal" ? DRAWER_CARDS[state] ?? null : null);

export interface Scene {
  /** 지도·서랍에서 굴뚝을 골랐나, 고른 굴뚝의 상태 */
  pickedState: StackState | null;
  /** 지도 자료로 센 숫자(자료가 없으면 null: 숫자를 붙이지 않고 카드도 빼지 않는다) */
  counts: NowCounts | null;
  hasFavorites: boolean;
}

export interface Starter { def: PresetDef; count: number | null }

/** 후보를 위에서부터 보며 조건이 맞는 카드를 최대 n장 고른다. 숫자가 0인 카드와 서랍이 이미 보여 주는 카드는 뺀다. */
export function chooseStarters(scene: Scene, hour: number, n = 3): Starter[] {
  const picked = scene.pickedState !== null;
  const drawer = picked ? drawerCardOf(scene.pickedState) : null;
  const groups = new Set<string>();
  const out: Starter[] = [];
  for (const def of STARTERS) {
    const w = def.when ?? {};
    if (w.picked !== undefined && w.picked !== picked) continue;
    if (w.state && w.state !== scene.pickedState) continue;
    if (w.hours && !(hour >= w.hours[0] && hour < w.hours[1])) continue;
    if (def.needs === "favorites" && !scene.hasFavorites) continue;
    if (def.group && groups.has(def.group)) continue;
    if (drawer && drawer.card === def.card) continue;
    const count = def.count && scene.counts ? scene.counts[def.count] : null;
    if (count === 0) continue;
    if (def.group) groups.add(def.group);
    out.push({ def, count });
    if (out.length >= n) break;
  }
  return out;
}

/** 대시보드가 채워 두고 에이전트 창이 읽는 지금 상황(창이 지도 자료를 따로 받지 않게) */
export const useScene = create<Scene>(() => ({ pickedState: null, counts: null, hasFavorites: false }));
