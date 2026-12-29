"use client";

import { useEffect, useMemo, useState } from "react";

import {
  hasMarketBenchmarkPrices,
  MARKET_BENCHMARKS,
  type MarketBenchmarkCandlestick,
  type MarketBenchmarkComparison,
  type MarketBenchmarkSymbol,
} from "@/domain/market-benchmark";
import { lockOnUnauthorizedResponse } from "@/ui/owner-request-lock";
import { prepareInvestmentBookBenchmark } from "@/domain/investment-book-benchmark";
import type { BookPoint, BookRecord } from "@/domain/investment-books";
import { shanghaiDay } from "@/domain/daily-asset-snapshots";
import { nextShanghaiMidnight } from "@/ui/shanghai-date-time";
import type { AssetSourceSummary } from "@/server/ports";
import { OWNER_LOCK_EVENT } from "@/shared/session-policy";

export type MarketBenchmarkCandles = Record<
  MarketBenchmarkSymbol,
  MarketBenchmarkCandlestick[]
>;

type MarketBenchmarkCandlesState =
  | { kind: "loading" }
  | { kind: "unavailable" }
  | { kind: "failed" }
  | { candles: MarketBenchmarkCandles; kind: "ready" };

export type MarketBenchmarkDataState =
  | Exclude<MarketBenchmarkCandlesState, { kind: "ready" }>
  | { kind: "idle" }
  | { kind: "missing"; symbols: MarketBenchmarkSymbol[] }
  | { comparison: MarketBenchmarkComparison; kind: "ready" };

type BenchmarkSource = Pick<AssetSourceSummary, "id" | "kind" | "accountId" | "lifecycle">;
type CandlesCache = {
  key: string;
  state?: Extract<MarketBenchmarkCandlesState, { kind: "ready" }>;
  request?: Promise<MarketBenchmarkCandlesState>;
};
let candlesCache: CandlesCache | null = null;
const candlesRetryListeners = new Set<() => void>();

function cacheKey(scope: string): string {
  return `${shanghaiDay(new Date())}:${scope}`;
}

function isMarketBenchmarkCandles(value: unknown): value is MarketBenchmarkCandles {
  if (typeof value !== "object" || value === null) return false;
  const candles = value as Record<string, unknown>;
  return MARKET_BENCHMARKS.every(({ symbol }) =>
    Array.isArray(candles[symbol]) && candles[symbol].every((candle) =>
      typeof candle === "object" &&
      candle !== null &&
      typeof (candle as Record<string, unknown>).close === "string" &&
      typeof (candle as Record<string, unknown>).time === "string",
    ),
  );
}

function readCandles(cache: CandlesCache): Promise<MarketBenchmarkCandlesState> {
  if (cache.request) return cache.request;
  // 请求不随图表隐藏而中断，让再次勾选指数及其他消费者复用同一次读取。
  const request = (async (): Promise<MarketBenchmarkCandlesState> => {
    const signal = AbortSignal.timeout(15_000);
    try {
      const response = await fetch("/api/market-benchmarks/candles", {
        cache: "no-store",
        signal,
      });
      if (lockOnUnauthorizedResponse(response)) return { kind: "failed" };
      if (response.status === 409) return { kind: "unavailable" };
      if (!response.ok) return { kind: "failed" };
      const body = await response.json().catch(() => null) as { candles?: unknown } | null;
      signal.throwIfAborted();
      if (!isMarketBenchmarkCandles(body?.candles)) return { kind: "failed" };
      const state = { candles: body.candles, kind: "ready" } as const;
      if (MARKET_BENCHMARKS.every(({ symbol }) => hasMarketBenchmarkPrices(state.candles[symbol]))) {
        cache.state = state;
      }
      return state;
    } catch {
      return { kind: "failed" };
    }
  })();
  cache.request = request;
  void request.finally(() => {
    if (cache.request === request) cache.request = undefined;
  });
  return request;
}

/** 让在监听的图表重试失败的读取；在途请求仍由共享缓存去重。 */
export function retryMarketBenchmarkCandles() {
  if (candlesCache?.state) return;
  for (const listener of candlesRetryListeners) listener();
}

function useMarketBenchmarkCandles(visible: boolean, sources: readonly BenchmarkSource[]): MarketBenchmarkCandlesState {
  const scope = JSON.stringify(sources.filter(source => source.kind === "longbridge")
    .map(source => [source.id, source.accountId, source.lifecycle ?? "connected"])
    .sort(([left], [right]) => left.localeCompare(right)));
  const [state, setState] = useState<{ scope: string; value: MarketBenchmarkCandlesState }>(() => ({
    scope,
    value: candlesCache?.key === cacheKey(scope) && candlesCache.state
      ? candlesCache.state : { kind: "loading" },
  }));

  useEffect(() => {
    let active = true;
    let revision = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    function refresh() {
      if (!active || !visible || document.visibilityState === "hidden") return;
      const key = cacheKey(scope);
      if (candlesCache?.key !== key) candlesCache = { key };
      const requestRevision = ++revision;
      const cached = candlesCache.state;
      setState(previous => {
        if (previous.scope === scope && (cached ? previous.value === cached : previous.value.kind === "loading")) return previous;
        return { scope, value: cached ?? { kind: "loading" } };
      });
      if (!cached) void readCandles(candlesCache).then(value => {
        if (active && requestRevision === revision) setState({ scope, value });
      });
      clearTimeout(timer);
      const nextDay = nextShanghaiMidnight(shanghaiDay(new Date()));
      timer = setTimeout(refresh, Math.max(1, nextDay - Date.now()));
    }
    function lock() {
      active = false;
      candlesCache = null;
      clearTimeout(timer);
      setState({ scope, value: { kind: "loading" } });
    }
    candlesRetryListeners.add(refresh);
    refresh();
    window.addEventListener(OWNER_LOCK_EVENT, lock);
    window.addEventListener("focus", refresh);
    document.addEventListener("visibilitychange", refresh);

    return () => {
      active = false;
      clearTimeout(timer);
      candlesRetryListeners.delete(refresh);
      window.removeEventListener(OWNER_LOCK_EVENT, lock);
      window.removeEventListener("focus", refresh);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [visible, scope]);

  if (state.scope !== scope) {
    return { kind: "loading" };
  }
  return state.value;
}

export function useInvestmentBookBenchmarkComparison(input: {
  enabledSymbols: MarketBenchmarkSymbol[];
  points: Pick<BookPoint, "day" | "total" | "netInvestment">[];
  combinedRatio(start: string, end: string): string | null;
  latest?: Pick<BookPoint, "day" | "total" | "netInvestment">;
  latestRatio(start: string, end: string): string | null;
  records: BookRecord[];
  sources: readonly BenchmarkSource[];
  visible: boolean;
}): MarketBenchmarkDataState {
  const visible = input.visible && input.enabledSymbols.length > 0;
  const candlesState = useMarketBenchmarkCandles(visible, input.sources);
  const prepared = useMemo<Exclude<MarketBenchmarkDataState, { kind: "ready" }> |
    { kind: "ready"; finish: ReturnType<typeof prepareInvestmentBookBenchmark> }>(() => {
    if (!visible) return { kind: "idle" };
    if (candlesState.kind !== "ready") return candlesState;
    const missing = input.enabledSymbols.filter(symbol => !hasMarketBenchmarkPrices(candlesState.candles[symbol]));
    if (missing.length) return { kind: "missing", symbols: missing };
    const finish = prepareInvestmentBookBenchmark({
      candles: candlesState.candles,
      enabledSymbols: input.enabledSymbols,
      points: input.points,
      records: input.records,
      combinedRatio: input.combinedRatio,
    });
    return { kind: "ready", finish };
  }, [visible, candlesState, input.enabledSymbols, input.points, input.records, input.combinedRatio]);
  return useMemo(() => prepared.kind === "ready"
    ? { kind: "ready", comparison: prepared.finish(input.latest, input.latestRatio) }
    : prepared, [prepared, input.latest, input.latestRatio]);
}
