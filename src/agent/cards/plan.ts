// 카드 폼의 규칙(순수 로직): 보이는 칸, 기본값, 검증, 그리고 폼을 "요청 계획(Query Plan)"으로 바꾸는 일.
// 화면(CardLauncher)은 이 함수들만 부른다. 같은 규칙을 서버(app/tools/catalog.py)가 같은 cards.json으로 다시 검사한다.
import { CATALOG_VERSION, cardById, resolveAlias, slotDef, time30Choices, type CardDef, type CardSlot, type Choice, type Engine, type OutputShape, type PresetDef, type Readiness } from "./catalog";

export type Value = string | number;
/** 칸의 값이 어디서 왔나: 카드의 기본값 · 지도에서 고른 선택 · 사용자가 직접 · 바로 보기(프리셋) · 에이전트(모델)가 채움 */
export type Source = "default" | "screen" | "user" | "preset" | "model";

export interface FormState {
  values: Record<string, Value | undefined>;
  sources: Record<string, Source>;
}

/** 지도에서 고른 것. 없으면 null */
export interface Picked { siteId: string | null; stackCode: string | null }

export interface QueryPlan {
  card: string;
  /** 이 계획을 만든 카탈로그. 서버와 다르면 서버가 새로고침을 안내한다 */
  version: string;
  category: string;
  output: OutputShape;
  readiness: Readiness;
  engine: Engine;
  waitFor?: string;
  args: Record<string, Value>;
  /** 칸마다 값의 출처. 기본값으로 채운 칸은 답변에서 알려야 한다 */
  sources: Record<string, Source>;
}

/** 이 카드에서 이 칸이 고를 수 있는 선택지(ready=false는 보이되 고를 수 없다) */
export function choicesOf(cs: CardSlot): Choice[] {
  const def = slotDef(cs);
  if (def.type === "time30") return time30Choices(def.edge);
  let all = def.choices ?? [];
  if (cs.only) all = cs.only.map((id) => all.find((c) => c.id === id)).filter((c): c is Choice => !!c);
  if (cs.allowNotReady) all = all.map(({ ready: _r, whyNot: _w, ...c }) => c);
  return all;
}

const isEnum = (cs: CardSlot) => ["enum", "time30"].includes(slotDef(cs).type);

/** visibleWhen의 모든 조건이 맞아야 보인다 */
export function isVisible(cs: CardSlot, values: FormState["values"]): boolean {
  return Object.entries(cs.visibleWhen ?? {}).every(([k, ids]) => ids.includes(String(values[k] ?? "")));
}

export const visibleSlots = (card: CardDef, values: FormState["values"]): CardSlot[] => card.slots.filter((cs) => isVisible(cs, values));

const SELECTED_FALLBACK: Record<string, string> = { stack_selected: "stack_named", site_selected: "site_named" };
const fromScreen = (slot: string, v: unknown) => slot === "scope" && (v === "stack_selected" || v === "site_selected");

/** 지도에서 고른 굴뚝·사업장이 있어야 쓸 수 있는 범위인가 */
export function scopeNeedsPick(scope: string | undefined, picked: Picked | null): boolean {
  if (scope === "stack_selected") return !(picked?.siteId && picked.stackCode);
  if (scope === "site_selected") return !picked?.siteId;
  return false;
}

/** 지도에서 고른 것을 가리키는 범위. 굴뚝까지 골랐으면 '선택한 굴뚝', 사업장만이면 '선택한 사업장' */
const pickedScope = (picked: Picked | null): string | null => (picked?.siteId ? (picked.stackCode ? "stack_selected" : "site_selected") : null);

/** 카드를 열 때의 처음 값. 지도에서 고른 것이 없으면 '선택한 …' 범위 대신 '이름으로'가 처음 값이다.
 *  기본이 전국인 카드도 지도에서 고른 것이 있고 그 카드가 선택한 범위를 받으면 그 범위로 연다(사업장 서랍에서 열었는데 전국으로 고정되지 않게). 전국은 선택지에 그대로 있다. */
export function initForm(card: CardDef, picked: Picked | null): FormState {
  const values: FormState["values"] = {};
  const sources: FormState["sources"] = {};
  for (const cs of card.slots) {
    let v = cs.default;
    if (cs.slot === "scope" && typeof v === "string" && scopeNeedsPick(v, picked)) v = SELECTED_FALLBACK[v] ?? v;
    if (cs.slot === "scope" && v === "national") {
      const ps = pickedScope(picked);
      if (ps && cs.only?.includes(ps)) v = ps;
      else if (ps === "stack_selected" && cs.only?.includes("site_selected")) v = "site_selected"; // 굴뚝은 못 받아도 그 사업장은 받는 카드
    }
    values[cs.slot] = v === "" ? undefined : v;
    sources[cs.slot] = fromScreen(cs.slot, v) ? "screen" : "default";
  }
  return { values, sources };
}

/** 에이전트가 질문에서 읽어 채운 칸을 폼에 미리 넣는다(예전 카드 id도 받는다). 사용자가 확인하고 고치게 한다. */
export function prefillForm(cardId: string, picked: Picked | null, args: Record<string, unknown>): { card: CardDef; form: FormState } | null {
  const { card, args: a } = resolveAlias(cardId, args);
  if (!card) return null;
  const form = initForm(card, picked);
  for (const cs of card.slots) {
    const v = a[cs.slot];
    if ((typeof v === "string" && v !== "") || typeof v === "number") {
      form.values[cs.slot] = v;
      form.sources[cs.slot] = "model";
    }
  }
  return { card, form };
}

export function setValue(form: FormState, slot: string, value: Value | undefined): FormState {
  return { values: { ...form.values, [slot]: value }, sources: { ...form.sources, [slot]: fromScreen(slot, value) ? "screen" : "user" } };
}

const empty = (v: Value | undefined) => v === undefined || v === "" || (typeof v === "number" && Number.isNaN(v));
const DATE = /^\d{4}-\d{2}-\d{2}$/;

/** 문제가 있으면 사람이 읽는 문장 목록을 돌려준다(비면 실행할 수 있다). 서버 catalog.check와 같은 규칙이다. */
/** 받침에 맞는 조사(을를·은는). 서버 app/tools/catalog.py josa와 같은 규칙(2026-12-04: '날짜을(를)'). */
export function josa(word: string, pair: string): string {
  const base = word.replace(/\s*\([^)]*\)\s*$/, "") || word; // '먼지(TSP)' → '먼지'
  for (const ch of [...base].reverse()) {
    const code = ch.charCodeAt(0) - 0xac00;
    if (code >= 0 && code <= 11171) return code % 28 ? pair[0] : pair[1];
    if (/[0-9A-Za-z]/.test(ch)) return `${pair[0]}(${pair[1]})`;
  }
  return `${pair[0]}(${pair[1]})`;
}

export function validate(card: CardDef, form: FormState, picked: Picked | null): string[] {
  const out: string[] = [];
  for (const cs of visibleSlots(card, form.values)) {
    const def = slotDef(cs);
    const v = form.values[cs.slot];
    if (empty(v)) {
      if (cs.required) out.push(`${def.label}${josa(def.label, "을를")} ${isEnum(cs) ? "선택" : "입력"}해 주십시오.`);
      continue;
    }
    if (isEnum(cs)) {
      const c = choicesOf(cs).find((x) => x.id === String(v));
      if (!c) out.push(`${def.label}의 값이 올바르지 않습니다.`);
      else if (c.ready === false) out.push(`${c.label}${josa(c.label, "은는")} 아직 볼 수 없습니다(${c.whyNot ?? "준비 중"}).`);
    } else if (def.type === "number") {
      const n = Number(v);
      if (Number.isNaN(n) || (def.min !== undefined && n < def.min) || (def.max !== undefined && n > def.max)) {
        const range = def.min !== undefined && def.max !== undefined ? `${def.min}~${def.max} 사이` : def.min !== undefined ? `${def.min} 이상` : "숫자";
        out.push(`${def.label}${josa(def.label, "은는")} ${range}의 숫자여야 합니다.`);
      }
    } else if (def.type === "date" && !DATE.test(String(v))) {
      out.push(`${def.label}${josa(def.label, "은는")} YYYY-MM-DD 형식이어야 합니다.`);
    }
  }
  for (const r of card.rules ?? []) {
    const hit = Object.entries(r.if).every(([k, ids]) => ids.includes(String(form.values[k] ?? "")));
    if (hit && Object.entries(r.require).some(([k, ids]) => !ids.includes(String(form.values[k] ?? "")))) out.push(r.message);
  }
  const scope = form.values.scope;
  if (scopeNeedsPick(typeof scope === "string" ? scope : undefined, picked)) {
    out.push(scope === "site_selected" ? "지도에서 사업장을 먼저 선택해 주십시오." : "지도에서 굴뚝을 먼저 선택해 주십시오.");
  }
  return out;
}

export function buildPlan(card: CardDef, form: FormState, picked: Picked | null): QueryPlan {
  const args: QueryPlan["args"] = {};
  const sources: QueryPlan["sources"] = {};
  for (const cs of visibleSlots(card, form.values)) {
    const v = form.values[cs.slot];
    if (empty(v)) continue;
    args[cs.slot] = typeof v === "string" && slotDef(cs).type === "number" ? Number(v) : (v as Value);
    sources[cs.slot] = form.sources[cs.slot] ?? "default";
  }
  // 지도에서 고른 대상은 이름이 아니라 식별자로 계획에 싣는다
  if (args.scope === "stack_selected" && picked?.siteId && picked.stackCode) args.target = `${picked.siteId}:${picked.stackCode}`;
  if (args.scope === "site_selected" && picked?.siteId) args.target = picked.siteId;
  return { card: card.id, version: CATALOG_VERSION, category: card.category, output: card.output, readiness: card.readiness, engine: card.engine, waitFor: card.waitFor, args, sources };
}

const labelOf = (card: CardDef, slot: string, value: Value): string => {
  const cs = card.slots.find((x) => x.slot === slot);
  const hit = cs ? choicesOf(cs).find((c) => c.id === String(value)) : undefined;
  return hit?.label ?? String(value);
};

/** 대화창에 남기는 한 줄: "기준 넘은·가까운 곳 — 범위 전국 · 물질 NOx · 기간 어제(기본값)" */
export function summarize(card: CardDef, plan: QueryPlan): string {
  const parts: string[] = [];
  for (const cs of card.slots) {
    if (!(cs.slot in plan.args)) continue;
    const src = plan.sources[cs.slot];
    const note = src === "default" ? "(기본값)" : src === "screen" ? "(화면 선택)" : src === "preset" ? "(바로 보기)" : "";
    parts.push(`${slotDef(cs).label} ${labelOf(card, cs.slot, plan.args[cs.slot])}${note}`);
  }
  return `${card.title}${parts.length ? ` — ${parts.join(" · ")}` : ""}`;
}

/** 바로 보기·상세 서랍 버튼: 카드의 처음 값에 정해 둔 칸 값을 덮어 계획을 만든다. 검증을 통과하지 못하면 첫 이유를 돌려준다. */
/** 서버가 만든 계획(꼬리물기)을 화면 계획으로. 칸은 서버가 검사한 그대로 쓴다(지도 선택으로 대상을 바꾸지 않는다). */
export function planFromServer(p: { card: string; args: Record<string, Value> }): QueryPlan | null {
  const card = cardById(p.card);
  if (!card) return null;
  const sources: QueryPlan["sources"] = Object.fromEntries(Object.keys(p.args).map((k) => [k, "preset" as const]));
  return { card: card.id, version: CATALOG_VERSION, category: card.category, output: card.output, readiness: card.readiness, engine: card.engine, waitFor: card.waitFor, args: { ...p.args }, sources };
}

export function planFromPreset(p: PresetDef, picked: Picked | null): { plan: QueryPlan; summary: string } | { error: string } {
  const card = cardById(p.card);
  if (!card) return { error: "카드를 찾을 수 없습니다." };
  const form = initForm(card, picked);
  for (const [k, v] of Object.entries(p.args)) {
    form.values[k] = v;
    form.sources[k] = fromScreen(k, v) ? "screen" : "preset";
  }
  const problems = validate(card, form, picked);
  if (problems.length) return { error: problems[0] };
  return { plan: buildPlan(card, form, picked), summary: p.title };
}
