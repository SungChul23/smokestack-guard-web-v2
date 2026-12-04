// 관제 화면 진입점. 데이터를 읽어 지도·목록·차트·지표 카드에 나눠 준다. 테마 공급자는 main.tsx(루트)에 있다.
import { useEffect, useMemo, useRef, useState } from "react";
import { apiGet } from "../api";
import { allSiteStates, countByLevel, formatSlot, type DayData, type SiteState } from "../data/model";
import { makeLoader, useDashboardData, usesApi, type DashboardData } from "../data/useDay";
import { useStackHistory, withHistory, type SeriesFetcher } from "../data/useStackHistory";
import { useFavoritesSync } from "../data/useFavorites";
import { LEVELS, type LevelKey } from "../logic/status";
import type { AgentSiteContext } from "../agent/AgentWindow";
import MapPanel from "../map/MapPanel";
import { isPreviewMode, PREVIEW_FRESHNESS_OFFSET_MS } from "../preview/mode"; // PREVIEW-ONLY
import { useSelection } from "../state/selection";
import AlertList from "./AlertList";
import ChartStylePanel from "./ChartStylePanel";
import type { SheetSnap } from "./MobileBottomSheet";
import MySitesPanel from "./MySitesPanel";
import NoticeBanner from "./NoticeBanner";
import NoticesPage from "./NoticesPage";
import { buildRisingNotices, type Notice } from "./notices";
import Shell, { type QuickSearchItem, type ShellProps } from "./Shell";
import SiteDetailDrawer from "./SiteDetailDrawer";
import { shortRegion } from "./siteMetrics";
import { setAgentToken } from "../agent/chatStore";
import { countNow, stackStateOf, useScene } from "../agent/starters";

type Props = Pick<ShellProps, "email" | "userName" | "onLogout"> & {
  /** 데이터 읽는 방법. 시험에서 가짜 데이터를 넣을 때만 쓴다. */
  load?: () => Promise<DashboardData>;
  /** 서버 API를 부를 로그인 토큰(운영) */
  accessToken?: string;
};

const LEVEL_ORDER: Record<LevelKey, number> = Object.fromEntries(LEVELS.map((l, i) => [l.key, i])) as Record<LevelKey, number>;

function compareBySeverity(a: SiteState, b: SiteState): number {
  const rankA = a.level ? LEVEL_ORDER[a.level] : -1;
  const rankB = b.level ? LEVEL_ORDER[b.level] : -1;
  if (rankA !== rankB) return rankB - rankA;
  const ratioA = a.ratio ?? -1;
  const ratioB = b.ratio ?? -1;
  if (ratioA !== ratioB) return ratioB - ratioA;
  return a.site.name.localeCompare(b.site.name, "ko");
}

export default function DashboardApp({ load, accessToken, ...props }: Props) {
  // 토큰은 갱신돼도 데이터를 다시 읽지 않도록 ref로 건다
  const tokenRef = useRef(accessToken);
  tokenRef.current = accessToken;
  const loader = useMemo(() => load ?? makeLoader(() => tokenRef.current), [load]);
  const live = !load && usesApi(); // 운영: 서버 데이터
  const state = useDashboardData(loader, live); // 30분 적재 직후 새 값으로 바꾼다
  useEffect(() => { setAgentToken(accessToken); }, [accessToken]); // 에이전트 요청에도 같은 로그인 토큰을 붙인다
  useFavoritesSync(accessToken, live); // 즐겨찾기는 Cognito sub 기준으로 서버에 저장한다
  const favoriteNotice = useSelection((s) => s.favoriteNotice);
  const [slotPick, setSlotPick] = useState<number | null>(null); // null = 최신
  const [settingsOpen, setSettingsOpen] = useState(false); // 그래프 설정 패널
  const [noticesPageOpen, setNoticesPageOpen] = useState(false); // 전체 공지 페이지
  const [agentOpen, setAgentOpen] = useState(false);
  const [agentSiteContext, setAgentSiteContext] = useState<AgentSiteContext | null>(null);
  const [mobileSheetSnap, setMobileSheetSnap] = useState<SheetSnap>("collapsed");
  const selectedSiteId = useSelection((s) => s.selectedSiteId);
  const clearSelection = useSelection((s) => s.clearSelection);

  // 사업장을 고르면 상세 서랍(#trend)에 초점을 맞출 수 있게 다음 프레임에 호출한다(기존 시험 호환)
  useEffect(() => {
    if (!selectedSiteId) return;
    const id = requestAnimationFrame(() => {
      const reduced = !!window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
      document.getElementById("trend")?.scrollIntoView?.({ behavior: reduced ? "auto" : "smooth", block: "start" });
    });
    return () => cancelAnimationFrame(id);
  }, [selectedSiteId]);

  const ready = state.status === "ready" ? state.data : null;

  // 새 값이 들어와 시점 목록이 한 칸씩 밀리면, 고른 시점이 같은 시각을 가리키도록 맞춘다(밀려 나가면 최신으로)
  const firstTime = useRef<number | null>(null);
  useEffect(() => {
    const first = ready?.day.times[0] ?? null;
    const prev = firstTime.current;
    firstTime.current = first;
    if (prev === null || first === null || prev === first) return;
    const shift = Math.round((first - prev) / (30 * 60 * 1000));
    setSlotPick((p) => (p === null || p - shift < 0 ? null : p - shift));
  }, [ready]);

  const slot = ready ? Math.min(slotPick ?? ready.day.times.length - 1, ready.day.times.length - 1) : 0;

  const states = useMemo(() => (ready ? allSiteStates(ready.sites, ready.day, slot) : []), [ready, slot]);
  const selected = ready?.sites.find((s) => s.id === selectedSiteId) ?? null;

  // 굴뚝을 누르면 그 굴뚝의 쌓인 전체 시계열을 받아 그래프의 달력·기간이 닿는 범위를 넓힌다(운영만). 받기 전에는 하루치로 그린다.
  // 상세 서랍의 현재 상태 계산은 하루치(day·slot) 그대로 두고, 추세 그래프에만 chartDay를 준다.
  const stackCode = useSelection((s) => s.selectedStackCode);
  const fetchSeries = useMemo<SeriesFetcher | null>(
    () => (live ? (key) => {
      const token = tokenRef.current;
      return token ? apiGet<DayData>(token, `/api/series?stack=${encodeURIComponent(key)}`) : Promise.reject(new Error("로그인 정보가 없다"));
    } : null),
    [live],
  );
  // 에이전트에 알릴 지금 선택: 상세 서랍이 보여 주는 굴뚝과 같게(고른 굴뚝 → 가장 높은 굴뚝 → 첫 굴뚝) 정한다.
  // 'AI에게 묻기'로 넘어온 문장·요약은 같은 사업장일 때만 이어 쓴다(다른 곳을 고르면 띠가 옛 사업장을 가리키지 않게).
  const agentContextNow = useMemo<AgentSiteContext | null>(() => {
    if (!selected) return null;
    const worst = states.find((s) => s.site.id === selected.id)?.worstStack ?? null;
    const code = stackCode ?? worst ?? selected.stacks[0]?.code ?? null;
    const asked = agentSiteContext?.siteId === selected.id ? agentSiteContext : null;
    return {
      siteId: selected.id,
      siteName: selected.name,
      stackCode: code,
      summary: asked && asked.stackCode === code ? asked.summary : `굴뚝 ${code ?? "—"}`,
      initialPrompt: asked?.initialPrompt,
      askNonce: asked?.askNonce,
    };
  }, [selected, stackCode, states, agentSiteContext]);
  // 에이전트 첫 화면 카드 3장이 쓸 지금 상황: 고른 굴뚝의 상태, 지도 자료로 센 지금 초과·근접 굴뚝 수, 즐겨찾기 여부
  const favoritesForScene = useSelection((s) => s.favorites);
  const nowCounts = useMemo(() => (ready ? countNow(ready.day) : null), [ready]);
  useEffect(() => {
    const key = selected && agentContextNow?.stackCode ? selected.stacks.find((s) => s.code === agentContextNow.stackCode)?.key ?? null : null;
    useScene.setState({
      pickedState: ready && key ? stackStateOf(ready.day, key) : null,
      counts: nowCounts,
      hasFavorites: favoritesForScene.length > 0,
    });
  }, [ready, selected, agentContextNow?.stackCode, nowCounts, favoritesForScene]);
  const chartStackKey = selected ? (selected.stacks.find((s) => s.code === stackCode) ?? selected.stacks[0])?.key ?? null : null;
  const history = useStackHistory(fetchSeries, chartStackKey, ready?.day.times[ready.day.times.length - 1]);
  const chartDay = useMemo(() => (ready ? withHistory(ready.day, chartStackKey, history) : null), [ready, chartStackKey, history]);

  // 최신 시점(마지막 칸) 상태: 상단 머리 알림 종 배지 · 로고 연기 색 · 내 사업장 · 빠른 검색
  const latestStates = useMemo(
    () => (ready && ready.day.times.length > 0 ? allSiteStates(ready.sites, ready.day, ready.day.times.length - 1) : []),
    [ready],
  );
  const latestCounts = useMemo(() => (ready ? countByLevel(latestStates) : null), [ready, latestStates]);

  // 상단 LIVE 공지는 이미 초과된 사업장이 아닌, 최근 6시간 상승 추세인 사업장을 보여 준다.
  const favorites = useSelection((s) => s.favorites);
  const selectSite = useSelection((s) => s.selectSite);
  const risingNotices = useMemo(() => (ready ? buildRisingNotices(ready.sites, ready.day) : []), [ready]);
  const pick = (n: Notice) => selectSite(n.siteId, n.stackCode);

  const favoriteStates = useMemo(() => {
    if (!favorites.length) return [];
    const set = new Set(favorites);
    return latestStates.filter((st) => set.has(st.site.id)).sort(compareBySeverity);
  }, [latestStates, favorites]);

  const searchItems = useMemo<QuickSearchItem[]>(
    () =>
      [...latestStates].sort(compareBySeverity).map((st) => ({
        siteId: st.site.id,
        name: st.site.name,
        region: shortRegion(st.site),
        address: st.site.address,
        level: st.level ?? "gap",
        ratio: st.ratio,
      })),
    [latestStates],
  );

  const handleAskAi = (ctx: AgentSiteContext) => {
    setAgentSiteContext(ctx);
    setAgentOpen(true);
  };

  if (!ready) {
    const note = state.status === "unavailable" ? `데이터 연결 전 (${state.reason})` : "데이터를 불러오는 중…";
    // 준비된 화면과 같은 구조로 둔다(데이터가 들어올 때 Shell이 새로 만들어지지 않게)
    return (
      <>
        {null}
        {null}
        {null}
        <Shell
          {...props}
          map={<p style={{ color: "var(--muted)" }}>{note}</p>}
          list={<p style={{ color: "var(--muted)" }}>{note}</p>}
        />
      </>
    );
  }

  const times = ready.day.times;
  const latestMs = times.length > 0 ? times[times.length - 1] : null;
  const freshnessNowMs = isPreviewMode() && latestMs !== null ? latestMs + PREVIEW_FRESHNESS_OFFSET_MS : undefined; // PREVIEW-ONLY

  const notice = favoriteNotice && (
    <p
      role="status"
      style={{
        position: "fixed",
        left: "50%",
        bottom: 24,
        transform: "translateX(-50%)",
        zIndex: 95,
        margin: 0,
        padding: "10px 16px",
        borderRadius: 10,
        background: "var(--panel-solid)",
        color: "var(--ink)",
        border: "1px solid var(--lv-warn)",
        fontSize: 15,
      }}
    >
      {favoriteNotice}
    </p>
  );

  const latestSlot = Math.max(times.length - 1, 0);
  const pastTimeLabel =
    times.length > 0 && slot < latestSlot
      ? (formatSlot(times[slot]).split(" ")[1] ?? formatSlot(times[slot]))
      : null;

  return (
    <>
      {notice}
      <ChartStylePanel
        open={settingsOpen}
        onClose={() => setSettingsOpen(false)}
      />
      <NoticesPage
        open={noticesPageOpen}
        items={risingNotices}
        sites={ready.sites}
        day={ready.day}
        latestMs={latestMs}
        freshnessNowMs={freshnessNowMs}
        favoriteIds={favorites}
        mode="rising"
        onClose={() => setNoticesPageOpen(false)}
        onPick={pick}
      />
      <Shell
        {...props}
        onOpenSettings={() => setSettingsOpen((v) => !v)}
        settingsOpen={settingsOpen}
        latestMs={latestMs}
        freshnessNowMs={freshnessNowMs}
        latestCounts={latestCounts}
        counts={latestCounts}
        pastTimeLabel={pastTimeLabel}
        onBackToLatest={() => setSlotPick(null)}
        mobileSheetSnap={mobileSheetSnap}
        onMobileSheetSnapChange={setMobileSheetSnap}
        notices={
          <NoticeBanner
            items={risingNotices}
            onPick={pick}
            onViewAll={() => setNoticesPageOpen(true)}
            ariaLabel="상승 추세 실시간 공지"
          />
        }
        map={
          <MapPanel
            states={states}
            geo={ready.geo}
            times={times}
            slot={slot}
            onSlot={setSlotPick}
          />
        }
        favoritesPanel={<MySitesPanel states={favoriteStates} day={ready.day} slot={latestSlot} />}
        favoritesCount={favoriteStates.length}
        list={<AlertList states={states} day={ready.day} slot={slot} pastTimeLabel={pastTimeLabel} />}
        listHasHeader
        trend={
          selected ? (
            <SiteDetailDrawer
              site={selected}
              sites={ready.sites}
              day={ready.day}
              chartDay={chartDay ?? undefined}
              slot={slot}
              onClose={clearSelection}
              onAskAi={handleAskAi}
            />
          ) : undefined
        }
        trendHasHeader={Boolean(selected)}
        trendTitle={selected ? `${selected.name} · 상세` : "사업장 상세"}
        onClearSelection={clearSelection}
        searchItems={searchItems}
        onSelectSearchItem={(siteId) => selectSite(siteId)}
        agentOpen={agentOpen}
        onAgentOpenChange={setAgentOpen}
        agentSiteContext={agentContextNow}
      />
    </>
  );
}
