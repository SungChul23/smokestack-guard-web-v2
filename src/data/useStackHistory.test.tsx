import { act, renderHook, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { DayData } from "./model";
import { clearHistoryCache, useStackHistory, withHistory, type SeriesFetcher } from "./useStackHistory";

const S = (nox: Array<string | null>) => ({ nox, sox: nox.map(() => null), noxLimit: "100", soxLimit: null });
const day: DayData = { times: [30, 60], stacks: { "1:1": S(["5", "6"]), "2:1": S(["7", "8"]) } };
const history: DayData = { times: [0, 30, 60], stacks: { "1:1": S(["1", "5", "6"]) } };

beforeEach(() => clearHistoryCache());

describe("withHistory: 하루치에 굴뚝의 전체 시계열을 얹는다", () => {
  it("받기 전·없는 굴뚝이면 그대로, 받으면 시점 목록과 그 굴뚝 값만 바뀐다", () => {
    expect(withHistory(day, "1:1", null)).toBe(day);
    expect(withHistory(day, null, history)).toBe(day);
    expect(withHistory(day, "2:1", history)).toBe(day); // 응답에 그 굴뚝이 없다
    const merged = withHistory(day, "1:1", history);
    expect(merged.times).toEqual([0, 30, 60]);
    expect(merged.stacks["1:1"].nox).toEqual(["1", "5", "6"]);
    expect(merged.stacks["2:1"]).toBe(day.stacks["2:1"]); // 다른 굴뚝은 손대지 않는다
  });
});

describe("useStackHistory: 굴뚝을 눌렀을 때만 받고, 같은 것은 다시 받지 않는다", () => {
  it("fetcher가 없으면(개발) 아무것도 받지 않는다", () => {
    const { result } = renderHook(() => useStackHistory(null, "1:1", 60));
    expect(result.current).toBeNull();
  });

  it("받는 동안은 null, 받으면 값. 같은 굴뚝·같은 최신 시각은 요청 한 번", async () => {
    const fetcher = vi.fn<SeriesFetcher>().mockResolvedValue(history);
    const { result, rerender } = renderHook(({ k }) => useStackHistory(fetcher, k, 60), { initialProps: { k: "1:1" } });
    expect(result.current).toBeNull();
    await waitFor(() => expect(result.current).toBe(history));
    rerender({ k: "1:1" });
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it("다른 굴뚝으로 갔다가 돌아와도 다시 요청하지 않는다", async () => {
    const other: DayData = { times: [0, 30, 60], stacks: { "2:1": S(["1", "2", "3"]) } };
    const fetcher = vi.fn<SeriesFetcher>().mockImplementation(async (k) => (k === "1:1" ? history : other));
    const { result, rerender } = renderHook(({ k }) => useStackHistory(fetcher, k, 60), { initialProps: { k: "1:1" } });
    await waitFor(() => expect(result.current).toBe(history));
    rerender({ k: "2:1" });
    await waitFor(() => expect(result.current).toBe(other));
    rerender({ k: "1:1" });
    expect(result.current).toBe(history);
    expect(fetcher).toHaveBeenCalledTimes(2);
  });

  it("최신 시각이 바뀌면(새 적재) 그 굴뚝을 새로 받는다", async () => {
    const fetcher = vi.fn<SeriesFetcher>().mockResolvedValue(history);
    const { rerender } = renderHook(({ t }) => useStackHistory(fetcher, "1:1", t), { initialProps: { t: 60 } });
    await waitFor(() => expect(fetcher).toHaveBeenCalledTimes(1));
    rerender({ t: 90 });
    await waitFor(() => expect(fetcher).toHaveBeenCalledTimes(2));
  });

  it("실패하면 null로 두고(하루치로 그린다) 다음에 다시 시도할 수 있다", async () => {
    const fetcher = vi.fn<SeriesFetcher>().mockRejectedValueOnce(new Error("503")).mockResolvedValue(history);
    const first = renderHook(() => useStackHistory(fetcher, "1:1", 60));
    await act(async () => { await Promise.resolve(); });
    expect(first.result.current).toBeNull();
    first.unmount();
    const again = renderHook(() => useStackHistory(fetcher, "1:1", 60));
    await waitFor(() => expect(again.result.current).toBe(history));
    expect(fetcher).toHaveBeenCalledTimes(2);
  });
});
