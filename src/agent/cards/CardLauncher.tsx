// 카드로 묻기: 대분류 → 카드 → 폼. 자유 입력 위에 놓이고, 폼을 채우면 요청 계획(Query Plan)을 만든다.
// 카드·칸의 정의는 cards.json(catalog.ts), 규칙은 plan.ts에 있다. 이 파일은 그리기만 한다.
import { useEffect, useId, useRef, useState } from "react";
import { useChat } from "../chatStore";
import { CATEGORIES, PRESETS, cardsOf, slotDef, type CardDef, type CardSlot, type Choice } from "./catalog";
import { buildPlan, choicesOf, initForm, planFromPreset, prefillForm, scopeNeedsPick, setValue, summarize, validate, visibleSlots, type FormState, type Picked, type QueryPlan, type Value } from "./plan";
import styles from "./CardLauncher.module.css";

interface Props {
  picked: Picked | null;
  onRun: (summary: string, plan: QueryPlan) => void;
}

const SOURCE_TEXT = { default: "기본값", screen: "화면 선택", user: "", preset: "바로 보기", model: "에이전트가 채움" } as const;

export default function CardLauncher({ picked, onRun }: Props) {
  const [cat, setCat] = useState<string | null>(null);
  const [card, setCard] = useState<CardDef | null>(null);
  const formRef = useRef<HTMLFormElement>(null);
  // 폼을 열면 제목이 카드 영역 위쪽에 오게 스크롤한다(아래쪽 '보기' 버튼은 붙어 있다)
  useEffect(() => { if (card) formRef.current?.scrollIntoView?.({ block: "nearest", behavior: "smooth" }); }, [card]);
  const [form, setForm] = useState<FormState | null>(null);
  const [errors, setErrors] = useState<string[]>([]);
  const uid = useId();

  // 에이전트가 폼으로 받겠다고 하면(자유 입력에서 대상이 모호하거나 빠졌을 때) 그 카드를 채워서 연다
  const request = useChat((st) => st.formRequest);
  useEffect(() => {
    if (!request) return;
    const made = prefillForm(request.card, picked, request.args); // 예전 카드 id(모델이 도구 이름으로 고른 카드)도 연다
    if (!made) return;
    setCat(made.card.category);
    setCard(made.card);
    setForm(made.form);
    setErrors([]);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- 요청(nonce)이 바뀔 때만 연다
  }, [request?.nonce]);

  const openCard = (c: CardDef) => {
    setCard(c);
    setForm(initForm(c, picked));
    setErrors([]);
  };
  const closeCard = () => { setCard(null); setForm(null); setErrors([]); };
  const toggleCat = (id: string) => { setCat(cat === id ? null : id); closeCard(); };

  const [presetError, setPresetError] = useState<string | null>(null);
  const runPreset = (id: string) => {
    const preset = PRESETS.find((p) => p.id === id);
    if (!preset) return;
    const made = planFromPreset(preset, picked);
    if ("error" in made) { setPresetError(made.error); return; }
    setPresetError(null);
    closeCard();
    onRun(made.summary, made.plan);
  };

  const change = (slot: string, value: Value | undefined) => {
    if (!form) return;
    setForm(setValue(form, slot, value));
    setErrors([]);
  };

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!card || !form) return;
    const problems = validate(card, form, picked);
    if (problems.length) { setErrors(problems); return; }
    const plan = buildPlan(card, form, picked);
    onRun(summarize(card, plan), plan);
    closeCard();
  };

  return (
    <section className={styles.root} aria-label="카드로 묻기">
      <div className={styles.presets} role="group" aria-label="바로 보기">
        <span className={styles.presetLead}>바로 보기</span>
        {PRESETS.map((p) => {
          const off = p.needs === "picked" && !(picked?.siteId && picked.stackCode); // 즐겨찾기가 없으면 서버가 이유를 말한다
          return (
            <button key={p.id} type="button" className={styles.preset} disabled={off} title={off ? "지도에서 굴뚝을 먼저 선택해 주십시오." : p.hint} onClick={() => runPreset(p.id)}>
              {p.title}
            </button>
          );
        })}
      </div>
      {presetError && <p className={styles.errors} role="alert">{presetError}</p>}
      <div className={styles.cats} role="group" aria-label="대분류">
        {CATEGORIES.map((c) => (
          <button key={c.id} type="button" className={styles.cat} aria-pressed={cat === c.id} title={c.lead} onClick={() => toggleCat(c.id)}>
            {c.title}
          </button>
        ))}
      </div>

      {cat && (
        <div className={styles.cards} role="group" aria-label={`${CATEGORIES.find((c) => c.id === cat)?.title} 카드`}>
          {cardsOf(cat).map((c) => (
            <button key={c.id} type="button" className={styles.card} aria-pressed={card?.id === c.id} onClick={() => openCard(c)}>
              <strong>{c.title}</strong>
              <span>{c.job}</span>
              {c.readiness === "waiting" && <em className={styles.badge}>준비 중</em>}
              {c.readiness === "ready" && c.engine === "law_search" && <em className={styles.badgeAi} title="문서를 찾은 뒤 AI가 요약합니다">AI 요약</em>}
            </button>
          ))}
        </div>
      )}

      {card && form && (
        <form ref={formRef} className={styles.form} aria-label={`${card.title} 폼`} onSubmit={submit} noValidate>
          <div className={styles.formHead}>
            <h4>{card.title}</h4>
            <button type="button" className={styles.close} aria-label="폼 닫기" onClick={closeCard}>×</button>
          </div>
          {card.readiness === "waiting" && (
            <p className={styles.note}>{`${card.waitFor ?? "다른 팀의 결과"}가 오면 실행됩니다. 지금은 요청만 만들어 볼 수 있습니다.`}</p>
          )}
          {card.note && <p className={styles.note}>{card.note}</p>}
          {visibleSlots(card, form.values).map((cs) => (
            <Field key={cs.slot} id={`${uid}-${cs.slot}`} cs={cs} form={form} picked={picked} onChange={change} />
          ))}
          {errors.length > 0 && (
            <ul className={styles.errors} role="alert">
              {errors.map((m) => <li key={m}>{m}</li>)}
            </ul>
          )}
          <div className={styles.actions}>
            <button type="submit" className={styles.run}>{card.readiness === "ready" ? "보기" : "요청 만들기"}</button>
          </div>
        </form>
      )}
    </section>
  );
}

function Field({ id, cs, form, picked, onChange }: { id: string; cs: CardSlot; form: FormState; picked: Picked | null; onChange: (slot: string, v: Value | undefined) => void }) {
  const def = slotDef(cs);
  const label = cs.label ?? def.label;
  const value = form.values[cs.slot];
  const source = value !== undefined && value !== "" ? SOURCE_TEXT[form.sources[cs.slot] ?? "default"] : "";
  const pickedHint = cs.slot === "scope" && scopeNeedsPick(String(value), picked) ? (value === "site_selected" ? "지도에서 사업장을 먼저 선택해 주십시오." : "지도에서 굴뚝을 먼저 선택해 주십시오.") : null;

  return (
    <div className={styles.field}>
      <label id={`${id}-l`} htmlFor={def.type === "enum" || def.type === "time30" ? undefined : id} className={styles.label}>
        {label}
        {source && <small className={styles.source}>{source}</small>}
      </label>
      {def.type === "enum" || def.type === "time30" ? (
        <div role="radiogroup" aria-labelledby={`${id}-l`} className={styles.choices}>
          {groups(choicesOf(cs)).map(([group, list]) => (
            <div key={group || "-"} className={group ? styles.choiceGroup : styles.choiceRow}>
              {group && <small className={styles.groupLabel}>{group}</small>}
              {list.map((c) => {
                const off = c.ready === false;
                return (
                  <button
                    key={c.id}
                    type="button"
                    role="radio"
                    aria-checked={String(value) === c.id}
                    aria-disabled={off || undefined}
                    disabled={off}
                    title={off ? c.whyNot : c.unit ? `단위 ${c.unit}` : undefined}
                    className={styles.choice}
                    onClick={() => onChange(cs.slot, c.id)}
                  >
                    {c.label}
                    {off && <small>{c.whyNot}</small>}
                  </button>
                );
              })}
            </div>
          ))}
        </div>
      ) : (
        <input
          id={id}
          className={styles.input}
          type={def.type === "number" ? "number" : def.type === "date" ? "date" : def.type === "datetime" ? "datetime-local" : "text"}
          value={value === undefined ? "" : String(value)}
          min={def.min}
          max={def.max}
          placeholder={def.placeholder}
          onChange={(e) => onChange(cs.slot, e.target.value === "" ? undefined : def.type === "number" ? Number(e.target.value) : e.target.value)}
        />
      )}
      {def.hint && (def.type === "number" || def.type === "time30") && <small className={styles.hint}>{def.hint}</small>}
      {pickedHint && <small className={styles.warn}>{pickedHint}</small>}
    </div>
  );
}

/** 선택지를 group으로 묶는다(group이 없으면 한 줄). 순서는 처음 나온 순서. */
function groups(list: Choice[]): [string, Choice[]][] {
  const out = new Map<string, Choice[]>();
  for (const c of list) out.set(c.group ?? "", [...(out.get(c.group ?? "") ?? []), c]);
  return [...out.entries()];
}
