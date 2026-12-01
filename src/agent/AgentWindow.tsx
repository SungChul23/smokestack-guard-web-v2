// 에이전트 창(옛 웹의 agent-frame.js·agent-frame-extras.js를 React로 옮기고 확장).
// - 자유 이동: 머리(빈 곳)나 왼쪽 위 손잡이를 끌어 어디로든 옮긴다. 방향키로 조금씩, 더블클릭·Home으로 원래 자리.
// - 자유 크기 조절: 가장자리 4곳 + 모서리 4곳을 끌어 폭·높이를 바꾼다(옛 웹은 좌우 폭만 가능했다). 방향키로 미세 조절, 가장자리 더블클릭은 그 방향만 기본 크기로.
// - 위치·크기·모드는 이 브라우저에만 저장한다(localStorage). 계산은 frameGeometry.ts(순수 로직).
// - 사이드(기본)/전체 모드, Esc는 전체 → 사이드 → 닫기. 폭 640px 이하에서는 전체 시트(이동·크기 조절 없음).
// - 모델·서버에는 아직 연결하지 않는다. 입력한 말은 화면에만 남고 어디로도 전송되지 않는다(⑤단계에서 /agent/chat 연결).
import { useEffect, useRef, useState, type ReactNode } from "react";
import { isPreviewMode } from "../preview/mode"; // PREVIEW-ONLY
import * as G from "./frameGeometry";
import { readMode, readRect, writeMode, writeRect, type FrameMode } from "./prefs";
import { WIDE_QUERY, useMediaQuery } from "./useMediaQuery";
import { useSelection } from "../state/selection";
import CardLauncher from "./cards/CardLauncher";
import ToolTable from "./cards/ToolTable";
import { downloadCsv, printReport } from "./reportExport";
import { CARD_URL, agentHeaders, openForm, pickTarget, postPlan, resetChat, sendMessage, useChat, type Step } from "./chatStore";
import styles from "./AgentWindow.module.css";

const STARTERS = ["선택한 굴뚝의 어제 NOx 평균은?", "오늘 초과한 굴뚝을 알려줘", "기준을 넘으면 어떤 절차가 진행돼?"];
const STEP = 16, BIG_STEP = 64;

const vp = (): G.Viewport => ({
  w: document.documentElement.clientWidth || window.innerWidth,
  h: document.documentElement.clientHeight || window.innerHeight,
});


// 기다리는 동안 보이는 점자 스피너(80ms마다 한 칸). 움직임을 줄이는 설정이면 멈춘 점 세 개만 보인다.
const SPIN = ["⠏⠀⠀", "⠋⠁⠀", "⠉⠉⠀", "⠈⠉⠁", "⠀⠉⠉", "⠀⠈⠙", "⠀⠀⠹", "⠀⠀⢸", "⠀⠀⣰", "⠀⢀⣠", "⠀⣀⣀", "⢀⣀⡀", "⣀⣀⠀", "⣄⡀⠀", "⣆⠀⠀", "⡇⠀⠀"];
function Spinner() {
  const [i, setI] = useState(0);
  const still = typeof window !== "undefined" && !!window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
  useEffect(() => {
    if (still) return;
    const t = window.setInterval(() => setI((n) => (n + 1) % SPIN.length), 80);
    return () => window.clearInterval(t);
  }, [still]);
  return <span aria-hidden="true" style={{ fontFamily: "monospace", whiteSpace: "pre" }}>{still ? "···" : SPIN[i]}</span>;
}
const KIND_ICON: Record<string, string> = { regex: "🔵", guardrail: "🛡️", bedrock: "🟠", code: "⚪", db: "🟢", card: "🟣" };
const KIND_NAME: Record<string, string> = { regex: "정규식", guardrail: "가드레일", bedrock: "Bedrock", code: "코드", db: "DB", card: "카드" };
/** 답을 내기까지 통과한 단계. 정규식 흐름을 손볼 때 어디서 갈렸는지 보려고 답 아래에 그대로 보여 준다. */
function PathView({ steps }: { steps: Step[] }) {
  if (!steps.length) return null;
  const bedrock = steps.some((s) => s.kind === "bedrock");
  return (
    <div className={styles.path} aria-label="통과한 단계">
      <strong>입력 → 흐름 → 출력{bedrock ? " · Bedrock 호출됨" : " · Bedrock 호출 없음"}</strong>
      <ol>
        {steps.map((s, i) => (
          <li key={i}>
            <span title={KIND_NAME[s.kind] ?? s.kind}>{KIND_ICON[s.kind] ?? "·"}</span> {s.stage}
            {s.detail ? <em> — {s.detail}</em> : null}
          </li>
        ))}
      </ol>
    </div>
  );
}

export interface AgentSiteContext {
  siteId: string;
  siteName: string;
  stackCode: string | null;
  summary: string;
  initialPrompt?: string;
}

interface Props {
  onClose: () => void;
  mascotOn: boolean;
  onMascotChange: (on: boolean) => void;
  siteContext?: AgentSiteContext | null;
}

const GripIcon = () => (
  <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="9" cy="6" r="1.7" /><circle cx="15" cy="6" r="1.7" /><circle cx="9" cy="12" r="1.7" /><circle cx="15" cy="12" r="1.7" /><circle cx="9" cy="18" r="1.7" /><circle cx="15" cy="18" r="1.7" /></svg>
);

export default function AgentWindow({ onClose, mascotOn, onMascotChange, siteContext }: Props) {
  const wide = useMediaQuery(WIDE_QUERY);
  const [mode, setModeState] = useState<FrameMode>(() => readMode());
  const [rect, setRectState] = useState<G.Rect | null>(() => readRect(vp()));
  const [dragging, setDragging] = useState(false);
  const messages = useChat((s) => s.messages);
  const [text, setText] = useState("");
  const pending = useChat((s) => s.pending); // 답을 기다리는 동안 스피너를 보여 준다
  const rectRef = useRef(rect);
  rectRef.current = rect;
  const modeRef = useRef(mode);
  modeRef.current = mode;
  const active = wide && mode === "side"; // 이동·크기 조절이 켜지는 조건
  const activeRef = useRef(active);
  activeRef.current = active;
  const cleanupRef = useRef<(() => void) | null>(null);
  const logRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  const setRect = (next: G.Rect | null) => {
    rectRef.current = next;
    setRectState(next);
  };
  const commit = (next: G.Rect) => { setRect(next); writeRect(next); };
  const reset = () => { setRect(null); writeRect(null); };
  const setMode = (m: FrameMode) => { setModeState(m); writeMode(m); };

  // ── 끌기(이동·크기 조절) ─────────────────────────────────────
  // 끄는 동안의 움직임·놓기는 window에서 받는다(포인터 캡처가 풀려도 끊기지 않게)
  const begin = (e: React.PointerEvent<HTMLElement>, kind: "move" | "size", edge?: G.Edge) => {
    if (!activeRef.current || e.button !== 0) return;
    e.preventDefault();
    const el = e.currentTarget, id = e.pointerId, sx = e.clientX, sy = e.clientY;
    const start = rectRef.current ?? G.defaultRect(vp()); // 기본 위치는 CSS와 같은 값이다
    try { el.setPointerCapture?.(id); } catch { /* 지원하지 않아도 window 리스너로 진행 */ }
    setDragging(true);
    const move = (ev: PointerEvent) => {
      if (ev.pointerId !== id) return;
      const dx = ev.clientX - sx, dy = ev.clientY - sy;
      setRect(kind === "move" ? G.moveRect(start, dx, dy, vp()) : G.resizeRect(start, edge as G.Edge, dx, dy, vp()));
    };
    const stop = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", finish);
      window.removeEventListener("pointercancel", finish);
      cleanupRef.current = null;
    };
    const finish = (ev: PointerEvent) => {
      if (ev.pointerId !== undefined && ev.pointerId !== id) return;
      stop();
      try { el.releasePointerCapture?.(id); } catch { /* 이미 놓임 */ }
      setDragging(false);
      if (rectRef.current) writeRect(rectRef.current); // 움직였을 때만 저장한다
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", finish);
    window.addEventListener("pointercancel", finish);
    cleanupRef.current = stop;
  };

  const onGripKey = (e: React.KeyboardEvent) => {
    if (!active) return;
    if (e.key === "Home") { e.preventDefault(); reset(); return; }
    if (!e.key.startsWith("Arrow")) return;
    e.preventDefault();
    commit(G.nudge(rectRef.current ?? G.defaultRect(vp()), e.key, e.shiftKey ? BIG_STEP : STEP, vp()));
  };
  const onEdgeKey = (e: React.KeyboardEvent, edge: G.Edge) => {
    if (!active || !e.key.startsWith("Arrow")) return;
    e.preventDefault();
    commit(G.resizeByKey(rectRef.current ?? G.defaultRect(vp()), edge, e.key, e.shiftKey ? BIG_STEP : STEP, vp()));
  };

  // ── 환경 변화·정리 ───────────────────────────────────────────
  useEffect(() => {
    const onResize = () => { if (rectRef.current) commit(G.clampRect(rectRef.current, vp())); };
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      if (modeRef.current === "full") setMode("side"); else onCloseRef.current();
    };
    document.addEventListener("keydown", onKey);
    inputRef.current?.focus({ preventScroll: true });
    return () => {
      document.removeEventListener("keydown", onKey);
      cleanupRef.current?.();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  // 스크롤: 새 글이 오면 아래로 따라가되, 답의 첫 줄이 대화 영역 위에 닿으면 더 내리지 않는다(긴 표가 와도 답을 처음부터 읽는다).
  // 사용자가 위로 올려 읽고 있으면(아래에서 떨어져 있으면) 움직이지 않는다.
  const msgRefs = useRef(new Map<number, HTMLDivElement>());
  const stick = useRef(true);
  const follow = () => {
    const el = logRef.current;
    if (!el || !stick.current) return;
    const last = messages[messages.length - 1];
    const node = last ? msgRefs.current.get(last.id) : undefined;
    const bottom = el.scrollHeight - el.clientHeight;
    const top = node && last?.who === "agent" ? node.getBoundingClientRect().top - el.getBoundingClientRect().top + el.scrollTop - 12 : bottom;
    const want = Math.min(bottom, top);
    if (want > el.scrollTop) el.scrollTop = want;
  };
  const onLogScroll = () => {
    const el = logRef.current;
    if (el) stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 48;
  };
  useEffect(() => {
    if (messages.length === 0) revealed.clear(); // 새 대화: id가 다시 1부터 시작한다
    stick.current = true; // 새 질문·새 답이 오면 다시 따라간다
    follow();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [messages, pending]);
  useEffect(() => {
    if (!siteContext?.initialPrompt) return;
    setText(siteContext.initialPrompt);
    inputRef.current?.focus({ preventScroll: true });
  }, [siteContext?.siteId, siteContext?.initialPrompt]);

  // ── 대화(아직 모델에 연결하지 않는다) ─────────────────────────
  const grow = () => {
    const el = inputRef.current;
    if (!el) return;
    el.style.height = "auto";
    const h = Math.min(el.scrollHeight, 140);
    el.style.height = `${h}px`;
    el.style.overflowY = el.scrollHeight > 140 ? "auto" : "hidden";
  };
  // 지도에서 고른 굴뚝을 에이전트에 알린다(사업장id:굴뚝번호). 고르지 않았으면 보내지 않는다.
  const selSite = useSelection((s) => s.selectedSiteId);
  const selCode = useSelection((s) => s.selectedStackCode);
  const selRef = useRef<string | null>(null);
  const selSiteRef = useRef<string | null>(null);
  selSiteRef.current = selSite ?? null; // 사업장만 골랐을 때도 알린다(개인 범위 카드가 쓴다)
  // 굴뚝을 따로 고르지 않았으면 상세 서랍이 보여 주는 굴뚝(siteContext.stackCode)을 쓴다: 사용자가 보는 것과 같은 대상
  const shownCode = selCode ?? (siteContext && siteContext.siteId === selSite ? siteContext.stackCode : null);
  selRef.current = selSite && shownCode ? `${selSite}:${shownCode}` : null;
  // 대화 상태는 chatStore에 있어서 창을 닫아도 남는다. 지우려면 머리의 "새 대화" 버튼(resetChat).
  const ctx = () => ({ stackId: selRef.current, siteId: selSiteRef.current });
  const submit = () => {
    const value = text.trim();
    if (!value || (CARD_URL && pending)) return; // 답이 오기 전에는 다음 질문을 받지 않는다
    setText("");
    requestAnimationFrame(grow);
    sendMessage(value, ctx());
  };

  const moved = active && rect;
  const style = moved ? { left: rect.x, top: rect.y, width: rect.w, height: rect.h, right: "auto", bottom: "auto" } : undefined;
  const full = mode === "full";

  return (
    <>
      {full && <div className={styles.backdrop} aria-hidden="true" />}
      <section
        id="agent-window"
        role="dialog"
        aria-label="에이전트 대화"
        className={`${styles.panel} ${dragging ? styles.dragging : ""}`}
        data-mode={mode}
        data-moved={moved ? "1" : undefined}
        style={style}
      >
        <div
          className={styles.header}
          data-draggable={active || undefined}
          onPointerDown={(e) => { if (!(e.target as HTMLElement).closest("button, input, textarea, a")) begin(e, "move"); }}
        >
          {active && (
            <button
              type="button"
              className={`${styles.btn} ${styles.grip}`}
              aria-label="창 이동 손잡이: 끌어서 옮기거나 방향키로 움직이세요. 더블클릭하면 원래 위치로 돌아갑니다"
              title="끌어서 창 이동 · 더블클릭하면 원래 위치"
              onPointerDown={(e) => begin(e, "move")}
              onDoubleClick={reset}
              onKeyDown={onGripKey}
            >
              <GripIcon />
            </button>
          )}
          <img src="/mascot.png" alt="" width={40} height={40} className={styles.headIcon} />
          <div className={styles.title} />
          {/* 화면 돌아다니기(마스코트) 스위치: 한 줄을 차지하지 않도록 머리에 둔다. 설명은 마우스를 올리면 보인다 */}
          <label className={styles.roam} title="화면 돌아다니기: 켜면 창을 닫았을 때 마스코트가 화면 가장자리를 돌아다닙니다. 끄면 우하단에 고정됩니다.">
            <span className={styles.roamText}>돌아다니기</span>
            <button
              type="button"
              role="switch"
              aria-checked={mascotOn}
              aria-label="화면 돌아다니기"
              className={`${styles.switch} ${mascotOn ? styles.switchOn : ""}`}
              onClick={() => onMascotChange(!mascotOn)}
            >
              <span className={styles.thumb} />
            </button>
          </label>
          <button
            type="button"
            className={`${styles.btn} ${styles.toggle}`}
            aria-label={full ? "사이드 창으로 줄이기" : "전체 창으로 넓히기"}
            title={full ? "사이드 창으로 줄이기" : "전체 창으로 넓히기"}
            onClick={() => setMode(full ? "side" : "full")}
          >
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M11 17l-5-5 5-5" /><path d="M18 17l-5-5 5-5" /></svg>
          </button>
          <button
            type="button"
            className={styles.btn}
            aria-label="새 대화 시작"
            title="새 대화 시작(지금까지의 대화가 지워집니다)"
            disabled={messages.length === 0 && !pending}
            onClick={resetChat}
          >
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 12a9 9 0 1 0 3-6.7" /><path d="M3 4v5h5" /></svg>
          </button>
          <button type="button" className={styles.btn} aria-label="에이전트 닫기" onClick={onClose}>
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" /></svg>
          </button>
        </div>

        {siteContext && (
          <div className={styles.contextBar} role="note" aria-label="선택된 사업장 맥락" title="질문에 굴뚝 이름이 없으면 이 굴뚝을 봅니다. 다른 이름을 말하면 그쪽을 봅니다.">
            <strong>{siteContext.siteName}</strong>
            <span>{siteContext.summary}</span>
            <em className={styles.contextHint}>이름 없이 물으면 이 굴뚝 기준</em>
          </div>
        )}

        <div ref={logRef} className={styles.log} role="log" aria-live="polite" onScroll={onLogScroll}>
          <div className={styles.inner}>
            {messages.length === 0 && (
              <div className={styles.welcome}>
                <img src="/mascot.png" alt="" width={96} height={108} />
                <h3>무엇을 확인할까요?</h3>
                <p>
                  {CARD_URL
                    ? "굴뚝 이름, 물질, 기간을 말씀해 주세요."
                    : isPreviewMode() // PREVIEW-ONLY
                      ? "미리보기에서는 사용할 수 없음 — 연결된 운영 환경에서 AI에게 질문할 수 있습니다." // PREVIEW-ONLY
                      : "굴뚝 이름, 물질, 기간을 말씀해 주세요.\n지금은 화면 틀만 보여 드리는 미리보기입니다."}
                </p>
                <div className={styles.chips}>
                  {STARTERS.map((s) => (
                    <button key={s} type="button" className={styles.chip} onClick={() => { setText(s); inputRef.current?.focus(); requestAnimationFrame(grow); }}>
                      {s}
                    </button>
                  ))}
                </div>
              </div>
            )}
            {messages.map((m) => (
              <div
                key={m.id}
                ref={(el) => { if (el) msgRefs.current.set(m.id, el); else msgRefs.current.delete(m.id); }}
                className={`${styles.msg} ${m.who === "user" ? styles.user : `${styles.agent} ${styles.notice}`}`}
              >
                <Reveal id={m.id} text={m.text} animate={m.who === "agent" && !!m.live} pre={!!m.live} onProgress={follow}>
                {m.engine === "law_search" && m.result?.status === "ok" && <small>문서를 찾은 뒤 AI가 요약한 답입니다. 아래 원문 인용으로 확인해 주십시오.</small>}
                {m.result?.tool === "period_report" && m.result.status === "ok" && (
                  <div className={styles.chips}>
                    <button type="button" className={styles.chip} onClick={() => void downloadCsv(m.result!, CARD_URL, agentHeaders())}>CSV로 받기</button>
                    <button type="button" className={styles.chip} onClick={() => void printReport(m.result!)}>PDF로 받기</button>
                  </div>
                )}
                {m.details?.length ? (
                  <details className={styles.more}>
                    <summary>자세히 보기</summary>
                    <p>{m.details.join("\n")}</p>
                    {m.result && <ToolTable result={m.result} />}
                  </details>
                ) : (
                  m.result && <ToolTable result={m.result} />
                )}
                {m.extra?.map((r, i) => <ToolTable key={i} result={r} />)}
                {m.form && (
                  <div className={styles.chips}>
                    <button type="button" className={styles.chip} onClick={() => openForm(m.form!.card, m.form!.args)}>폼 다시 열기</button>
                  </div>
                )}
                {m.pick && (
                  <div className={styles.chips}>
                    {m.pick.options.map((o) => (
                      <button key={o.id} type="button" className={styles.chip} onClick={() => pickTarget(m.pick as NonNullable<typeof m.pick>, o)}>{o.label}</button>
                    ))}
                  </div>
                )}
                {m.plan && !m.result && (
                  <details>
                    <summary>만든 요청 계획 보기</summary>
                    <pre style={{ whiteSpace: "pre-wrap", fontSize: 13 }}>{JSON.stringify(m.plan, null, 2)}</pre>
                  </details>
                )}
                {m.path && <PathView steps={m.path} />}
                {m.who === "agent" && !m.live && !m.plan && <small>화면 틀 미리보기입니다. 입력한 내용은 어디로도 전송되지 않습니다.</small>}
                </Reveal>
              </div>
            ))}
            {pending && (
              <div className={`${styles.msg} ${styles.agent}`} role="status">
                <p>생각중 <Spinner /></p>
              </div>
            )}
          </div>
        </div>

        <CardLauncher
          picked={selSite || selCode ? { siteId: selSite ?? null, stackCode: selCode ?? null } : null}
          onRun={(summary, plan) => postPlan(summary, plan)}
        />

        <form className={styles.composer} onSubmit={(e) => { e.preventDefault(); submit(); }}>
          <div className={styles.composerRow}>
            <label className={styles.sr} htmlFor="agent-window-input">질문 입력</label>
            <textarea
              ref={inputRef}
              id="agent-window-input"
              rows={1}
              maxLength={1000}
              placeholder="질문을 입력하세요"
              value={text}
              onChange={(e) => { setText(e.target.value); requestAnimationFrame(grow); }}
              onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); submit(); } }}
            />
            <button type="submit" className={`${styles.btn} ${styles.send}`} aria-label="보내기" disabled={!!CARD_URL && pending}>
              <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 19V5" /><path d="M5 12l7-7 7 7" /></svg>
            </button>
          </div>
          {!CARD_URL && <p className={styles.foot}>모델이 연결되기 전이라 답변은 만들어지지 않습니다.</p>}
        </form>

        {active && G.EDGES.map((edge) => {
          const side = edge.length === 1;
          return (
            <div
              key={edge}
              className={`${styles.edge} ${styles[`edge_${edge}`]}`}
              data-edge={edge}
              role={side ? "separator" : undefined}
              aria-orientation={side ? (edge === "n" || edge === "s" ? "horizontal" : "vertical") : undefined}
              aria-hidden={side ? undefined : true}
              tabIndex={side ? 0 : undefined}
              aria-label={side ? `${G.EDGE_LABEL[edge]}: 끌어서 크기 조절, 방향키로 미세 조절, 더블클릭하면 이 방향만 기본 크기` : undefined}
              title={side ? "끌어서 크기 조절" : undefined}
              onPointerDown={(e) => begin(e, "size", edge)}
              onKeyDown={(e) => onEdgeKey(e, edge)}
              onDoubleClick={() => commit(G.resetEdge(rectRef.current ?? G.defaultRect(vp()), edge, vp()))}
            />
          );
        })}
      </section>
    </>
  );
}

/** 이미 차례로 보여 준 답(창을 닫았다 열어도 다시 흘리지 않는다). 새 대화면 비운다. */
const revealed = new Set<number>();
/** 시험·'동작 줄이기' 설정에서는 바로 다 보여 준다 */
const canAnimate = () =>
  import.meta.env.MODE !== "test" && !(typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches);

/**
 * 답을 한 번에 내지 않고 차례로 보여 준다: 글은 낱말 단위로 약 1초 안에 흘리고, 다 나온 뒤 표·버튼을 띄운다.
 * 서버 응답은 이미 다 와 있다(화면 효과). 처음 보는 새 답에만 쓰고, 지난 답은 그대로 보여 준다.
 */
function Reveal({ id, text, animate, pre, onProgress, children }: { id: number; text?: string; animate: boolean; pre: boolean; onProgress: () => void; children: ReactNode }) {
  const words = (text ?? "").split(/(\s+)/);
  const instant = !animate || revealed.has(id) || !canAnimate();
  const [n, setN] = useState(instant ? words.length : 0);
  useEffect(() => {
    if (instant) { revealed.add(id); return; }
    const step = Math.max(1, Math.ceil(words.length / 40)); // 길어도 약 40번(1초)에 끝난다
    let i = 0;
    const timer = window.setInterval(() => {
      i = Math.min(words.length, i + step);
      setN(i);
      onProgress();
      if (i >= words.length) { window.clearInterval(timer); revealed.add(id); }
    }, 25);
    return () => window.clearInterval(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const done = n >= words.length;
  useEffect(() => { if (done) onProgress(); }, [done]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <>
      {text && <p style={pre ? { whiteSpace: "pre-wrap" } : undefined} aria-busy={!done}>{done ? text : words.slice(0, n).join("")}</p>}
      {done && <div className={instant ? undefined : styles.rise}>{children}</div>}
    </>
  );
}
