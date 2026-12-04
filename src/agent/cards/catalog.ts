// 카드 카탈로그. 정의는 cards.json 한 곳에 있다(서버 smokestack-guard services/dashboard-agent/app/catalog/cards.json의 복사본).
// 이 파일은 그 JSON에 타입을 붙이고 찾기 함수만 둔다. 카드를 늘리거나 고치는 일은 서버 쪽 cards.json에서 하고
// scripts/sync_catalog.sh로 여기에 복사한다(서버가 같은 규칙으로 다시 검사하므로 손으로 이 파일을 고치면 어긋난다).
// 구조: 대분류(category) → 카드(card) → 폼 칸(slot). 칸의 종류·선택지는 slots에 한 번만, 카드는 필요한 칸을 골라 쓴다.
import raw from "./cards.json";

export type SlotType = "enum" | "text" | "number" | "date" | "datetime" | "time30";

export interface Choice {
  id: string;
  label: string;
  /** false면 보이되 고를 수 없다(이유를 whyNot으로 보여 준다) */
  ready?: boolean;
  whyNot?: string;
  /** 물질의 단위(ppm, mg/Sm³) */
  unit?: string;
  /** 선택지가 많을 때 묶어 보여 줄 이름 */
  group?: string;
}

export interface SlotDef {
  type: SlotType;
  label: string;
  hint?: string;
  choices?: Choice[];
  min?: number;
  max?: number;
  placeholder?: string;
  /** time30: from(00:00~23:30) | to(00:30~24:00) */
  edge?: "from" | "to";
}

/** 카드가 쓰는 칸 한 개 */
export interface CardSlot {
  slot: string;
  required?: boolean;
  default?: string | number;
  /** 이 카드에서 허용할 선택지 id(없으면 칸 정의의 전부) */
  only?: string[];
  label?: string;
  placeholder?: string;
  /** 다른 칸의 값이 이 중 하나일 때만 보인다(모든 조건이 맞아야 한다) */
  visibleWhen?: Record<string, string[]>;
  /** 선택지를 이 카드에서 바꿔 쓴다 */
  choices?: Choice[];
  /** 자료가 없는 선택지도 고를 수 있다(법령 문서는 물질 7종 모두 찾는다) */
  allowNotReady?: boolean;
}

/** 값 사이의 관계 규칙: if의 값이면 require의 값이어야 한다 */
export interface Rule { if: Record<string, string[]>; require: Record<string, string[]>; message: string }

/** ready 지금 실행됨 · waiting 다른 팀 결과(E 판정·예측, B 수집 기록, C 계약)를 기다림 */
export type Readiness = "ready" | "waiting";
export type OutputShape = "value" | "table" | "trend" | "compare" | "doc" | "verdict";
/** db SQL 조회 · law_fixed 정리해 둔 답 · law_search 문서 검색 + AI 요약(카드 중 유일하게 모델을 부른다) */
export type Engine = "db" | "law_fixed" | "law_search";

export interface CardDef {
  id: string;
  category: string;
  title: string;
  /** 관제 담당자가 하는 일(한 줄) */
  job: string;
  /** 결과를 읽을 때 알아야 할 것(판정이 아니라는 것 등) */
  note?: string;
  output: OutputShape;
  readiness: Readiness;
  waitFor?: string;
  engine: Engine;
  slots: CardSlot[];
  rules?: Rule[];
}

export interface CategoryDef { id: string; title: string; lead: string; when?: string }

export interface PresetDef {
  id: string;
  title: string;
  hint?: string;
  card: string;
  args: Record<string, string | number>;
  /** picked: 지도에서 굴뚝을 골라야 함 · favorites: 즐겨찾기가 있어야 함 */
  needs?: "picked" | "favorites";
  /** 첫 화면 후보의 상황: 굴뚝을 골랐나, 고른 굴뚝의 상태, [시작, 끝) 시각(브라우저) */
  when?: { picked?: boolean; state?: "high" | "missing" | "normal"; hours?: [number, number] };
  /** 지도 자료로 센 숫자(카드 실행과 같은 정의). 0이면 그 카드를 뺀다 */
  count?: "exceed" | "near";
  /** 같은 group은 한 장만 */
  group?: string;
}

interface Alias { card: string; args?: Record<string, string | number>; rename?: Record<string, string>; drop?: string[] }

interface CatalogFile {
  version: string;
  slots: Record<string, SlotDef>;
  categories: CategoryDef[];
  cards: CardDef[];
  starters: { list: PresetDef[] };
  drawer: Record<string, PresetDef | string>;
  aliases: Record<string, Alias | string>;
}

const CATALOG = raw as unknown as CatalogFile;

export const CATALOG_VERSION = CATALOG.version;
export const SLOTS: Record<string, SlotDef> = CATALOG.slots;
export const CATEGORIES: CategoryDef[] = CATALOG.categories;
export const CARDS: CardDef[] = CATALOG.cards;
/** 채팅 첫 화면 카드 후보(위에서부터 상황이 맞는 3장, agent/starters.ts가 고른다) */
export const STARTERS: PresetDef[] = CATALOG.starters.list;
/** 상세 서랍 카드: 고른 굴뚝 상태별 1장(정상은 없음) */
export const DRAWER_CARDS: Partial<Record<"high" | "missing", PresetDef>> = Object.fromEntries(
  Object.entries(CATALOG.drawer).filter((e): e is [string, PresetDef] => !e[0].startsWith("$") && typeof e[1] === "object"),
);
const ALIASES: Record<string, Alias> = Object.fromEntries(
  Object.entries(CATALOG.aliases).filter((e): e is [string, Alias] => !e[0].startsWith("$") && typeof e[1] === "object"),
);

/** 30분 칸 경계. 시작은 00:00~23:30, 끝은 00:30~24:00 */
const MARKS = Array.from({ length: 49 }, (_, i) => `${String(Math.floor(i / 2)).padStart(2, "0")}:${i % 2 ? "30" : "00"}`);
export const time30Choices = (edge: "from" | "to" = "from"): Choice[] =>
  (edge === "from" ? MARKS.slice(0, 48) : MARKS.slice(1)).map((t) => ({ id: t, label: t }));

export const slotDef = (cs: CardSlot): SlotDef => {
  const base = SLOTS[cs.slot];
  if (!base) throw new Error(`카탈로그에 없는 칸: ${cs.slot}`);
  return { ...base, label: cs.label ?? base.label, placeholder: cs.placeholder ?? base.placeholder, choices: cs.choices ?? base.choices };
};

export const cardById = (id: string): CardDef | undefined => CARDS.find((c) => c.id === id);
/** 대분류의 카드: 지금 되는 카드가 먼저, 기다리는 카드는 뒤에 */
export const cardsOf = (category: string): CardDef[] =>
  CARDS.filter((c) => c.category === category).sort((a, b) => Number(a.readiness !== "ready") - Number(b.readiness !== "ready"));

/** 예전 카드 id(저장된 계획, 모델의 request_form이 도구 이름으로 고른 카드)를 새 카드와 칸으로 바꾼다 */
export function resolveAlias(id: string, args: Record<string, unknown> = {}): { card: CardDef | undefined; args: Record<string, unknown> } {
  const a = ALIASES[id];
  if (!a) return { card: cardById(id), args };
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(args)) if (!a.drop?.includes(k)) out[a.rename?.[k] ?? k] = v;
  return { card: cardById(a.card), args: { ...out, ...(a.args ?? {}) } };
}
