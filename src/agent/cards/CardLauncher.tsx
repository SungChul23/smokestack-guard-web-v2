// 도움말 시트('?'): 무엇을 물어볼 수 있는지 대분류 5줄 + 예시 카드. 예시를 누르면 그 카드의 폼이 열린다(칸을 고르는 일은 여기서만 한다).
// 평소에는 닫혀 있다. 열기: 입력창 왼쪽 '?' · 꼬리물기의 '조건 바꾸기'(openForm). 폼을 채우면 요청 계획(Query Plan)을 만든다.
// 카드·칸의 정의는 cards.json(catalog.ts), 규칙은 plan.ts에 있다. 이 파일은 그리기만 한다.
import { useEffect, useId, useRef, useState } from "react";
import { showCards, useChat } from "../chatStore";
import { CATEGORIES, cardsOf, slotDef, type CardDef, type CardSlot, type Choice } from "./catalog";
import { buildPlan, choicesOf, initForm, prefillForm, scopeNeedsPick, setValue, summarize, validate, visibleSlots, type FormState, type Picked, type QueryPlan, type Value } from "./plan";
import styles from "./CardLauncher.module.css";

interface Props {
  picked: Picked | null;
  onRun: (summary: string, plan: QueryPlan) => void;
}

const SOURCE_TEXT = { default: "기본값", screen: "화면 선택", user: "", preset: "바로 보기", model: "에이전트가 채움" } as const;

export default function CardLauncher({ picked: screenPicked, onRun }: Props) {
  // 꼬리물기의 '조건 바꾸기'처럼 다른 굴뚝을 대상으로 연 폼은 그 대상을 '선택한 굴뚝'으로 쓴다(지도 선택으로 바꾸지 않는다)
  const [fixed, setFixed] = useState<Picked | null>(null);
  const picked = fixed ?? screenPicked;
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
  const open = useChat((st) => st.cardsOpen);
  useEffect(() => {
    if (!request) return;
    const t = typeof request.args.target === "string" ? request.args.target : "";
    const target = t ? { siteId: t.split(":")[0], stackCode: t.split(":")[1] ?? null } : null;
    setFixed(target);
    const made = prefillForm(request.card, target ?? screenPicked, request.args); // 예전 카드 id(모델이 도구 이름으로 고른 카드)도 연다
    if (!made) return;
    setCat(made.card.category);
    setCard(made.card);
    setForm(made.form);
    setErrors([]);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- 요청(nonce)이 바뀔 때만 연다
  }, [request?.nonce]);

  const openCard = (c: CardDef) => {
    setFixed(null);
    setCard(c);
    setForm(initForm(c, screenPicked));
    setErrors([]);
  };
  const closeCard = () => { setCard(null); setForm(null); setErrors([]); setFixed(null); };
  const close = () => { closeCard(); setCat(null); showCards(false); };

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
    close();
  };

  if (!open) return null;

  return (
    <section className={styles.sheet} role="dialog" aria-label="무엇을 물어볼 수 있나요">
      <div className={styles.topRow}>
        <strong>{card ? card.title : "무엇을 물어볼 수 있나요"}</strong>
        <span className={styles.topActions}>
          {card && <button type="button" className={styles.toggle} onClick={closeCard}>‹ 목록</button>}
          <button type="button" className={styles.toggle} aria-label="도움말 닫기" onClick={close}>닫기</button>
        </span>
      </div>

      {!card && (
        <ul className={styles.helpList} aria-label="대분류">
          {CATEGORIES.map((c) => {
            const all = cardsOf(c.id);
            const shown = cat === c.id ? all : all.filter((x) => x.readiness === "ready").slice(0, 3);
            return (
              <li key={c.id} className={styles.helpRow}>
                <div className={styles.helpHead}>
                  <strong>{c.title}</strong>
                  <small>{c.when ?? c.lead}</small>
                </div>
                <div className={styles.helpChips} role="group" aria-label={`${c.title} 예시`}>
                  {shown.map((x) => (
                    <button key={x.id} type="button" className={styles.chipCard} onClick={() => openCard(x)} title={x.job}>
                      {x.title}
                      {x.readiness === "waiting" && <em className={styles.badgeWait}>준비 중</em>}
                      {x.readiness === "ready" && x.engine === "law_search" && <em className={styles.badgeAi} title="문서를 찾은 뒤 AI가 요약합니다">AI 요약</em>}
                    </button>
                  ))}
                  {all.length > shown.length && (
                    <button type="button" className={styles.more} onClick={() => setCat(c.id)}>더 보기 {all.length - shown.length}</button>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      )}

      {card && form && (
        <form ref={formRef} className={styles.form} aria-label={`${card.title} 폼`} onSubmit={submit} noValidate>
          <p className={styles.note}>{card.job}</p>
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

export function Field({ id, cs, form, picked, onChange }: { id: string; cs: CardSlot; form: FormState; picked: Picked | null; onChange: (slot: string, v: Value | undefined) => void }) {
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
