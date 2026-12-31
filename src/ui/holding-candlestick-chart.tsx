"use client";

import { useEffect, useMemo, useRef, useState } from "react";

import { longbridgeQuoteTime, type LongbridgeRealtimeQuote } from "@/domain/longbridge-realtime";
import type { AssetHolding, LongbridgeHoldingCandlePeriod, LongbridgeHoldingCandlestick, LongbridgeHoldingTrendPoint } from "@/server/ports";
import { applyHoldingChartQuote, chartDecimal, holdingChartQuote, holdingQuotePeriod, type HoldingChartData } from "@/ui/holding-candlestick-live";
import { HoldingCandlestickPlot, type CandleWindow } from "@/ui/holding-candlestick-plot";
import { LongbridgeRealtimeNotice } from "@/ui/longbridge-realtime-notice";
import type { LongbridgeRealtimeState } from "@/ui/use-longbridge-realtime";
import type { ProfitColorScheme } from "@/ui/profit-color-scheme";
import { VibeButton } from "@/ui/vibe/vibe-button";
import { VibeIcon } from "@/ui/vibe/vibe-icon";
import { VibeSegmentedControl } from "@/ui/vibe/vibe-segmented-control";
import { VibeDialog } from "@/ui/vibe/vibe-dialog";
import { VibeNotice } from "@/ui/vibe/vibe-notice";
import { lockOnUnauthorizedResponse, OWNER_SESSION_EXPIRED_MESSAGE, readJsonResult } from "@/ui/owner-request-lock";

interface CandlestickResponse {
  candles?: LongbridgeHoldingCandlestick[];
  trend?: LongbridgeHoldingTrendPoint[];
  error?: string;
}

const PERIODS: ReadonlyArray<{ value: LongbridgeHoldingCandlePeriod; label: string }> = [
  { value: "five-day", label: "5日" },
  { value: "day", label: "日K" },
  { value: "week", label: "周K" },
  { value: "month", label: "月K" },
  { value: "year", label: "年K" },
  { value: "min-1", label: "1分" },
];

type LoadedData = HoldingChartData;

/** 只在本次持仓查看期间缓存和合并请求；切换周期不取消仍可复用的读取。 */
function createChartSession(sourceId: string, symbol: string) {
  let locked = false;
  let latestQuote: LongbridgeRealtimeQuote | null = null;
  const cache = new Map<LongbridgeHoldingCandlePeriod, LoadedData>();
  const requests = new Map<LongbridgeHoldingCandlePeriod, {
    controller: AbortController;
    promise: Promise<LoadedData>;
    quotes: LongbridgeRealtimeQuote[];
  }>();
  const READ_TIMEOUT_MS = 15_000;
  function clear() {
    requests.forEach(({ controller }) => controller.abort());
    requests.clear();
    cache.clear();
    latestQuote = null;
  }
  function receiveQuote(quote: LongbridgeRealtimeQuote) {
    if (locked || quote === latestQuote || quote.symbol !== symbol || (longbridgeQuoteTime(quote.timestamp) ?? 0) < (longbridgeQuoteTime(latestQuote?.timestamp) ?? 0)) return;
    latestQuote = quote;
    requests.forEach(request => request.quotes.push(quote));
    cache.forEach((data, period) => cache.set(period, applyHoldingChartQuote(data, period, quote)));
  }
  function invalidate() {
    cache.forEach((data, period) => cache.set(period, { ...data, receivedAt: 0 }));
  }
  function read(period: LongbridgeHoldingCandlePeriod, fresh = false): Promise<LoadedData> {
    if (locked) return Promise.reject(new Error(OWNER_SESSION_EXPIRED_MESSAGE));
    const cached = cache.get(period);
    if (!fresh && cached && Date.now() - cached.receivedAt < 60_000) return Promise.resolve(cached);
    const pending = requests.get(period);
    if (pending) return pending.promise;
    const controller = new AbortController();
    const quoteAtRequest = longbridgeQuoteTime(latestQuote?.timestamp) ?? 0;
    const quotes: LongbridgeRealtimeQuote[] = [];
    const promise = (async () => {
      const timeout = setTimeout(() => controller.abort(new Error("长桥 K 线读取超时，请重试。")), READ_TIMEOUT_MS);
      try {
        const response = await fetch("/api/asset-sources/candles", {
          method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ sourceId, symbol, period }),
          cache: "no-store", redirect: "error", signal: controller.signal,
        });
        const result = await readJsonResult<CandlestickResponse>(response);
        controller.signal.throwIfAborted();
        if (lockOnUnauthorizedResponse(response)) {
          locked = true;
          clear();
          throw new Error(OWNER_SESSION_EXPIRED_MESSAGE);
        }
        if (!response.ok || result === null) throw new Error(result?.error ?? "长桥 K 线读取失败");
        const candles = (result.candles ?? []).filter((candle) =>
          Number.isFinite(Date.parse(candle.time)) &&
          [candle.open, candle.high, candle.low, candle.close].every(value => chartDecimal(value) !== null),
        );
        const trend = (result.trend ?? []).filter((point) =>
          Number.isFinite(Date.parse(point.time)) && chartDecimal(point.price) !== null,
        );
        const raw = period === "five-day" ? result.trend : result.candles;
        const valid = period === "five-day" ? trend : candles;
        if (!Array.isArray(raw) || (raw.length > 0 && !valid.length)) {
          throw new Error("长桥返回的行情无法显示，请重试。");
        }
        // 请求期间的同秒成交和中间高低点都要保留，盘外报价不参与常规盘投影。
        let data: LoadedData = { candles, trend, receivedAt: Date.now(), quoteAt: quoteAtRequest };
        for (const quote of quotes) data = applyHoldingChartQuote(data, period, quote);
        cache.set(period, data);
        return data;
      } finally {
        clearTimeout(timeout);
      }
    })().finally(() => {
      if (requests.get(period)?.controller === controller) requests.delete(period);
    });
    requests.set(period, { controller, promise, quotes });
    return promise;
  }
  return { cache, clear, invalidate, read, receiveQuote };
}

export type CandleViewport = { period: LongbridgeHoldingCandlePeriod; window?: CandleWindow };

export function HoldingCandlestickChart({ viewport, onViewportChange, holding, name, inline, onClose, onRetryRealtime, profitColorScheme, realtimeQuote, realtimeState, sourceId }: {
  viewport?: CandleViewport;
  onViewportChange?(value: CandleViewport): void;
  holding: AssetHolding;
  name: string;
  inline?: boolean;
  onClose(): void;
  onRetryRealtime?: () => void;
  profitColorScheme: ProfitColorScheme;
  realtimeQuote?: LongbridgeRealtimeQuote;
  realtimeState?: LongbridgeRealtimeState;
  sourceId: string;
}) {
  const { currency, symbol } = holding;
  const [expanded, setExpanded] = useState(false);
  const [period, setPeriod] = useState<LongbridgeHoldingCandlePeriod>(viewport?.period ?? "day");
  const range = useRef(viewport?.window);
  const session = useMemo(() => createChartSession(sourceId, symbol), [sourceId, symbol]);
  const [loaded, setLoaded] = useState<{ session: typeof session; period: LongbridgeHoldingCandlePeriod; data: LoadedData } | null>(null);
  const [failure, setFailure] = useState<{ session: typeof session; period: LongbridgeHoldingCandlePeriod; message: string } | null>(null);
  const [loading, setLoading] = useState(true);
  const requestCurrent = useRef<() => Promise<void>>(async () => {});
  const boundaryAttempt = useRef({ session, key: "", at: 0 });
  const boundaryTimer = useRef<number | null>(null);
  const previousConnection = useRef(realtimeState);
  const quote = useMemo(() => holdingChartQuote(holding, realtimeQuote), [holding, realtimeQuote]);

  useEffect(() => () => session.clear(), [session]);

  useEffect(() => {
    let active = true;
    let reading = false;
    setFailure(null);
    const cached = session.cache.get(period);
    if (cached) setLoaded({ session, period, data: cached });
    setLoading(!cached);
    async function update(fresh = false) {
      if (reading) return;
      reading = true;
      if (active) setLoading(true);
      try {
        const data = await session.read(period, fresh);
        if (active) {
          setLoaded({ session, period, data });
          setFailure(null);
        }
      } catch (caught) {
        if (!active) return;
        if (caught instanceof Error && caught.message === OWNER_SESSION_EXPIRED_MESSAGE) setLoaded(null);
        setFailure({ session, period, message: caught instanceof Error ? caught.message : "长桥 K 线读取失败" });
      } finally {
        reading = false;
        if (active) setLoading(false);
      }
    }
    const request = () => update(true);
    requestCurrent.current = request;
    const updateVisible = () => { if (document.visibilityState !== "hidden") void update(true); };
    void update();
    document.addEventListener("visibilitychange", updateVisible);
    window.addEventListener("focus", updateVisible);
    return () => {
      active = false;
      if (requestCurrent.current === request) requestCurrent.current = async () => {};
      document.removeEventListener("visibilitychange", updateVisible);
      window.removeEventListener("focus", updateVisible);
    };
  }, [period, session]);

  useEffect(() => {
    if (!quote) return;
    session.receiveQuote(quote);
    const data = session.cache.get(period);
    if (data) setLoaded({ session, period, data });
  }, [quote, period, session]);

  const current = loaded?.session === session && loaded.period === period ? loaded.data : session.cache.get(period) ?? null;
  const error = failure?.session === session && failure.period === period ? failure.message : null;
  const plotReady = !!(period === "five-day" ? current?.trend.length : current?.candles.length);
  const waiting = loading || (!current && !error);
  const missingKey = current && quote ? holdingQuotePeriod(current, period, quote)?.missingKey : null;
  useEffect(() => () => {
    if (boundaryTimer.current !== null) window.clearTimeout(boundaryTimer.current);
    boundaryTimer.current = null;
  }, [missingKey, session]);

  useEffect(() => {
    if (!missingKey || boundaryTimer.current !== null || document.visibilityState === "hidden") return;
    const attempt = boundaryAttempt.current;
    if (attempt.session === session && attempt.key === missingKey && Date.now() - attempt.at < 5_000) return;
    // 同一缺失周期的后续推送不推迟首次补读，失败后等新行情触发重试。
    boundaryTimer.current = window.setTimeout(() => {
      boundaryTimer.current = null;
      if (document.visibilityState === "hidden") return;
      boundaryAttempt.current = { session, key: missingKey, at: Date.now() };
      void requestCurrent.current();
    }, 400);
  }, [missingKey, quote, session]);

  useEffect(() => {
    const previous = previousConnection.current;
    previousConnection.current = realtimeState;
    if (realtimeState === "ready" && previous !== "ready") {
      // 保留各周期可用图，后台补齐断线期间可能漏掉的柱。
      session.invalidate();
      if (document.visibilityState !== "hidden") void requestCurrent.current();
    }
  }, [realtimeState, session]);

  // 首屏成功后最多两个后台读取；先预取五日，避免反复切换时串行等待网络。
  const hasData = loaded?.session === session;
  useEffect(() => {
    if (!hasData || (realtimeState && realtimeState !== "ready")) return;
    let active = true;
    const queue = PERIODS.map((item) => item.value);
    async function worker() {
      while (active && queue.length > 0) {
        const next = queue.shift()!;
        try { await session.read(next); }
        catch { /* 预取失败留待用户切换时重试，不打断当前图表。 */ }
      }
    }
    void worker();
    void worker();
    return () => { active = false; };
  }, [hasData, realtimeState, session]);

  function reload() {
    void requestCurrent.current();
  }
  const close = inline ? () => setExpanded(false) : onClose;
  const description = `${symbol}，${currency}，常规盘，未复权，${symbol.endsWith(".US") ? "纽约时间" : "交易所时间"}`;
  const periods = (
        <div className="holding-candlestick-chart__periods">
          <VibeSegmentedControl<LongbridgeHoldingCandlePeriod> label="K线周期" options={PERIODS} value={period} onValueChange={next => {
            if (period === next) return;
            range.current = undefined;
            setPeriod(next);
            onViewportChange?.({ period: next });
          }} />
        </div>
  );
  const chart = (
      <div className="holding-candlestick-chart" data-testid="holding-candlestick-chart">
        {realtimeState && onRetryRealtime ? <LongbridgeRealtimeNotice state={realtimeState} retry={onRetryRealtime} sourceId={sourceId} /> : null}
        {current && plotReady ? (
          <div aria-busy={loading}>
            <HoldingCandlestickPlot initialWindow={range.current} onWindowChange={window => {
              range.current = window;
              onViewportChange?.({ period, window });
            }} candles={current.candles} currency={currency} key={`${sourceId}:${symbol}:${period}`}
              entranceKey={`price:${sourceId}:${symbol}`} period={period} profitColorScheme={profitColorScheme}
              realtimeQuote={quote ?? undefined} symbol={symbol} trend={current.trend} />
          </div>
        ) : (
          <div className="holding-candlestick-chart__status" role={error && !waiting ? "alert" : "status"}>
            <p>{waiting ? "正在读取行情…" : error ?? (period === "five-day" ? "暂无近五日走势" : "暂无可用 K 线")}</p>
            {!waiting && error && <VibeButton onClick={reload} size="compact" type="button">重试</VibeButton>}
          </div>
        )}
        {plotReady && error && <VibeNotice
          actions={<VibeButton disabled={loading} onClick={reload} size="compact" type="button" variant="text">重试</VibeButton>}
          role="alert" tone="error">
          历史行情更新失败，保留上次数据：{error}
        </VibeNotice>}
      </div>
  );
  if (inline && !expanded) return <section className="inline-candles" aria-label={name + " K线"}>
    <div className="slim-row"><small>{description}</small>
      <VibeButton type="button" aria-label="放大K线" size="compact" variant="text" shape="square" onClick={() => setExpanded(true)}>
        <VibeIcon name="fullscreen" />
      </VibeButton>
    </div>
    {chart}
    {periods}
  </section>;
  return (
    <VibeDialog
      actions={periods}
      aria-label={`查看 ${name} K线`}
      className="holding-candlestick-dialog"
      description={description}
      headerActions={
        <VibeButton aria-label="关闭K线" onClick={close} shape="square" size="compact" title="关闭" type="button" variant="text">
          <VibeIcon name="close" />
        </VibeButton>
      }
      onClose={close}
      title={`${name} K线`}
      titleId="holding-candlestick-chart-title"
    >
      {chart}
    </VibeDialog>
  );
}
