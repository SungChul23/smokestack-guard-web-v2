// 에이전트가 정보가 부족하다고 할 때(자유 입력 → request_form) 대화 말풍선 안에 띄우는 작은 폼.
// - 질문에서 이미 읽은 값(출처 '에이전트가 채움')은 잠가서 보여 주기만 하고, 빈 칸만 입력받는다.
// - 기본값으로 정해지는 칸은 한 줄로 알려 준다(바꿀 칸이 아니다).
// - 잘못 알아들었으면 값을 고치는 대신 '다르게 묻기'로 원래 질문을 입력칸에 되돌려 다시 묻는다.
import { useId, useState } from "react";
import { slotDef, type CardSlot } from "./catalog";
import { Field } from "./CardLauncher";
import { buildPlan, choicesOf, prefillForm, setValue, summarize, validate, visibleSlots, type Picked, type QueryPlan, type Value } from "./plan";
import styles from "./CardLauncher.module.css";

interface Props {
  card: string;
  args: Record<string, Value>;
  /** 서버가 알려 준 빈 칸(없으면 비어 있는 필수 칸) */
  missing: string[];
  picked: Picked | null;
  onRun: (summary: string, plan: QueryPlan) => void;
  /** 원래 질문을 입력칸에 되돌린다 */
  onRephrase?: () => void;
}

const empty = (v: Value | undefined) => v === undefined || v === "";

/** 칸 값을 사람이 읽는 글로(선택지는 이름으로) */
function shown(cs: CardSlot, v: Value | undefined): string {
  if (empty(v)) return "";
  const c = choicesOf(cs).find((x) => x.id === String(v));
  return c ? c.label : String(v);
}

export default function InlineForm({ card: cardId, args, missing, picked, onRun, onRephrase }: Props) {
  const made = prefillForm(cardId, picked, args);
  const [form, setForm] = useState(made?.form ?? null);
  const [errors, setErrors] = useState<string[]>([]);
  const [done, setDone] = useState(false);
  const uid = useId();
  // 처음에 비어 있던 칸만 입력받는다(입력하는 동안 잠기지 않게 처음 상태로 정한다)
  const [open] = useState(() => new Set(made ? made.card.slots.filter((cs) => missing.includes(cs.slot) || (cs.required && empty(made.form.values[cs.slot]))).map((cs) => cs.slot) : []));
  if (!made || !form) return null;
  const card = made.card;

  const visible = visibleSlots(card, form.values);
  const locked = visible.filter((cs) => !open.has(cs.slot) && form.sources[cs.slot] === "model" && !empty(form.values[cs.slot]));
  const defaults = visible.filter((cs) => !open.has(cs.slot) && form.sources[cs.slot] !== "model" && !empty(form.values[cs.slot]));
  const editable = visible.filter((cs) => open.has(cs.slot));

  const change = (slot: string, value: Value | undefined) => {
    setForm(setValue(form, slot, value));
    setErrors([]);
  };
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const problems = validate(card, form, picked);
    if (problems.length) { setErrors(problems); return; }
    const plan = buildPlan(card, form, picked);
    setDone(true);
    onRun(summarize(card, plan), plan);
  };

  return (
    <form className={`${styles.form} ${styles.inline}`} aria-label={`${card.title} 빈 칸 채우기`} onSubmit={submit} noValidate>
      <div className={styles.formHead}>
        <h4>{card.title}</h4>
      </div>
      {locked.length > 0 && (
        <ul className={styles.lockedList} aria-label="질문에서 읽은 값(고정)">
          {locked.map((cs) => (
            <li key={cs.slot} className={styles.locked} title="질문에서 읽은 값이라 바꿀 수 없습니다. 다르면 '다르게 묻기'를 눌러 주십시오.">
              <span>{cs.label ?? slotDef(cs).label}</span>
              <strong>{shown(cs, form.values[cs.slot])}</strong>
              <em>고정</em>
            </li>
          ))}
        </ul>
      )}
      {editable.map((cs) => (
        <Field key={cs.slot} id={`${uid}-${cs.slot}`} cs={cs} form={form} picked={picked} onChange={change} />
      ))}
      {defaults.length > 0 && (
        <p className={styles.note}>기본값: {defaults.map((cs) => `${cs.label ?? slotDef(cs).label} ${shown(cs, form.values[cs.slot])}`).join(" · ")}</p>
      )}
      {errors.length > 0 && (
        <ul className={styles.errors} role="alert">
          {errors.map((m) => <li key={m}>{m}</li>)}
        </ul>
      )}
      <div className={`${styles.actions} ${styles.inlineActions}`}>
        {onRephrase && <button type="button" className={styles.ghost} onClick={onRephrase} disabled={done}>다르게 묻기</button>}
        <button type="submit" className={styles.run} disabled={done}>{done ? "보냈습니다" : "보기"}</button>
      </div>
    </form>
  );
}
