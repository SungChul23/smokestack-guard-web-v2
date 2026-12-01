// 굴뚝 한 곳의 쌓인 전체 시계열(/api/series). 굴뚝을 누른 뒤에 받아서 그래프의 달력·기간 버튼이 닿는 범위를 넓힌다.
// - 받기 전에는 null이라 화면은 지금 하루치로 먼저 그린다(끊기지 않는다).
// - 같은 굴뚝·같은 최신 시각이면 메모리에 둔 것을 쓴다(다시 요청하지 않는다). 최신 시각이 바뀌면(30분 적재) 새로 받는다.
// - 브라우저 저장소에는 남기지 않는다(30분마다 바뀌고, 굴뚝 하나는 작다).
import { useEffect, useState } from "react";
import type { DayData } from "./model";

export type SeriesFetcher = (stackKey: string) => Promise<DayData>;

const MAX_KEPT = 30;
const kept = new Map<string, DayData>();

/** 시험용: 보관한 것을 비운다 */
export function clearHistoryCache() {
  kept.clear();
}

function remember(id: string, value: DayData) {
  kept.delete(id);
  kept.set(id, value);
  while (kept.size > MAX_KEPT) kept.delete(kept.keys().next().value as string); // 오래된 것부터 버린다
}

/**
 * fetcher가 없으면(개발·시험) 아무것도 받지 않는다. latest는 지금 화면의 최신 시각(ms)이다.
 * 받는 중이거나 실패하면 null(하루치로 그린다). 실패는 조용히 넘기고 다음에 누를 때 다시 시도한다.
 */
export function useStackHistory(fetcher: SeriesFetcher | null, stackKey: string | null, latest: number | undefined): DayData | null {
  const id = stackKey && latest !== undefined ? `${stackKey}@${latest}` : null;
  const [got, setGot] = useState<{ id: string; data: DayData } | null>(null);

  useEffect(() => {
    if (!fetcher || !stackKey || !id || kept.has(id)) return;
    let alive = true;
    fetcher(stackKey)
      .then((data) => {
        remember(id, data);
        if (alive) setGot({ id, data });
      })
      .catch(() => {});
    return () => { alive = false; };
  }, [fetcher, stackKey, id]);

  if (!id) return null;
  return kept.get(id) ?? (got?.id === id ? got.data : null);
}

/** 하루치 화면 데이터에 이 굴뚝의 전체 시계열을 얹는다. 시점 목록은 전체 시계열의 것으로 바뀐다 */
export function withHistory(day: DayData, stackKey: string | null, history: DayData | null): DayData {
  const series = stackKey && history ? history.stacks[stackKey] : undefined;
  if (!history || !series || !stackKey) return day;
  return { times: history.times, stacks: { ...day.stacks, [stackKey]: series } };
}
