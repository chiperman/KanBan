"use client";

import { useEffect, useMemo, useRef, useState } from "react";

import { longbridgeQuoteTime, type LongbridgeRealtimeQuote } from "@/domain/longbridge-realtime";
import type { LongbridgeTrade, LongbridgeTradeDaySummary, LongbridgeTradeSync } from "@/domain/longbridge-trades";
import { longbridgeMarketTimeZone } from "@/domain/longbridge-symbols";
import type { AssetHolding, LongbridgeHoldingCandlePeriod, LongbridgeHoldingCandlestick, LongbridgeHoldingTrendPoint } from "@/server/ports";
import { AssetFinancialValue } from "@/ui/asset-financial-value";
import { formatAssetQuantity } from "@/ui/asset-price-display";
import { applyHoldingChartQuote, chartDecimal, holdingChartQuote, holdingQuotePeriod, type HoldingChartData } from "@/ui/holding-candlestick-live";
import { HoldingCandlestickPlot } from "@/ui/holding-candlestick-plot";
import { LongbridgeRealtimeNotice } from "@/ui/longbridge-realtime-notice";
import type { LongbridgeRealtimeState } from "@/ui/use-longbridge-realtime";
import type { ProfitColorScheme } from "@/ui/profit-color-scheme";
import { TradeDayLegend } from "@/ui/trade-day-marker";
import { VibeButton } from "@/ui/vibe/vibe-button";
import { VibeIcon } from "@/ui/vibe/vibe-icon";
import { VibeSegmentedControl } from "@/ui/vibe/vibe-segmented-control";
import { VibeDialog } from "@/ui/vibe/vibe-dialog";
import { VibeNotice } from "@/ui/vibe/vibe-notice";
import { lockOnUnauthorizedResponse, OWNER_SESSION_EXPIRED_MESSAGE, readJsonResult } from "@/ui/owner-request-lock";
import { requestLongbridgeTradeDays, requestLongbridgeTrades } from "@/ui/longbridge-trade-requests";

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
        const response = await fetch(
          `/api/asset-sources/${encodeURIComponent(sourceId)}/candles?symbol=${encodeURIComponent(symbol)}&period=${period}`,
          { cache: "no-store", signal: controller.signal },
        );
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
        if (period === "five-day" ? trend.length === 0 : candles.length === 0) {
          throw new Error(period === "five-day" ? "长桥暂未返回可展示的近五日走势" : "长桥暂未返回可展示的 K 线数据");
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

export function HoldingCandlestickChart({ holding, name, inline, onClose, onRetryRealtime, profitColorScheme, realtimeQuote, realtimeState, sourceId }: {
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
  const [period, setPeriod] = useState<LongbridgeHoldingCandlePeriod>("day");
  const session = useMemo(() => createChartSession(sourceId, symbol), [sourceId, symbol]);
  const [loaded, setLoaded] = useState<{ session: typeof session; period: LongbridgeHoldingCandlePeriod; data: LoadedData } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [tradeDayReload, setTradeDayReload] = useState(0);
  const tradeDaysKey = `${sourceId}\0${symbol}`;
  const [tradeDays, setTradeDays] = useState<{
    key: string;
    days: LongbridgeTradeDaySummary[];
    sync?: LongbridgeTradeSync;
    loading: boolean;
    error?: string;
  }>({ key: "", days: [], loading: true });
  const [selectedTradeDay, setSelectedTradeDay] = useState<string>();
  const [tradeDetails, setTradeDetails] = useState<{
    key: string;
    trades: LongbridgeTrade[];
    total: number;
    loading: boolean;
    error?: string;
  }>();
  const [tradeDetailReload, setTradeDetailReload] = useState(0);
  const requestCurrent = useRef<() => Promise<void>>(async () => {});
  const boundaryAttempt = useRef({ session, key: "", at: 0 });
  const boundaryTimer = useRef<number | null>(null);
  const previousConnection = useRef(realtimeState);
  const quote = useMemo(() => holdingChartQuote(holding, realtimeQuote), [holding, realtimeQuote]);
  const tradeTime = useMemo(() => new Intl.DateTimeFormat("zh-CN", {
    timeZone: longbridgeMarketTimeZone(symbol),
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  }), [symbol]);
  const activeTradeDays: typeof tradeDays = tradeDays.key === tradeDaysKey
    ? tradeDays
    : { key: tradeDaysKey, days: [], loading: true };
  const tradeDaysByDay = useMemo(
    () => new Map(activeTradeDays.days.map((day) => [day.day, day])),
    [activeTradeDays.days],
  );

  useEffect(() => () => session.clear(), [session]);

  useEffect(() => {
    const controller = new AbortController();
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(25_000)]);
    setTradeDays(current => current.key === tradeDaysKey
      ? { ...current, loading: true, error: undefined }
      : { key: tradeDaysKey, days: [], loading: true });
    void requestLongbridgeTradeDays(sourceId, {
      scope: "market",
      symbol,
      refresh: tradeDayReload > 0,
    }, signal).then((data) => {
      if (!controller.signal.aborted) {
        setTradeDays({ key: tradeDaysKey, days: data.days, sync: data.sync, loading: false });
      }
    }, (caught: unknown) => {
      if (controller.signal.aborted) return;
      const message = caught instanceof Error && caught.name === "TimeoutError"
        ? "成交标记读取超时，K 线仍可查看。"
        : caught instanceof Error ? caught.message : "未能读取成交标记，K 线仍可查看。";
      setTradeDays(current => current.key === tradeDaysKey
        ? { ...current, loading: false, error: message }
        : { key: tradeDaysKey, days: [], loading: false, error: message });
    });
    return () => controller.abort();
  }, [sourceId, symbol, tradeDayReload, tradeDaysKey]);

  const selectedDaySummary = selectedTradeDay ? tradeDaysByDay.get(selectedTradeDay) : undefined;
  const detailKey = `${sourceId}\0${symbol}\0${selectedTradeDay ?? ""}`;
  useEffect(() => {
    if (period !== "day" || !selectedTradeDay || !selectedDaySummary) {
      setTradeDetails(undefined);
      return;
    }
    const controller = new AbortController();
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(25_000)]);
    setTradeDetails(current => current?.key === detailKey
      ? { ...current, loading: true, error: undefined }
      : { key: detailKey, trades: [], total: 0, loading: true });
    void requestLongbridgeTrades(sourceId, {
      scope: "market",
      symbol,
      fromDay: selectedTradeDay,
      toDay: selectedTradeDay,
      limit: 200,
      offset: 0,
    }, signal).then((data) => {
      if (!controller.signal.aborted) {
        setTradeDetails({
          key: detailKey,
          trades: data.trades,
          total: data.total,
          loading: false,
        });
      }
    }, (caught: unknown) => {
      if (controller.signal.aborted) return;
      const message = caught instanceof Error && caught.name === "TimeoutError"
        ? "当日成交读取超时。"
        : caught instanceof Error ? caught.message : "未能读取当日成交。";
      setTradeDetails(current => current?.key === detailKey
        ? {
          ...current,
          loading: false,
          error: current.trades.length > 0 ? `更新失败，继续显示上次结果：${message}` : message,
        }
        : { key: detailKey, trades: [], total: 0, loading: false, error: message });
    });
    return () => controller.abort();
  }, [detailKey, period, selectedDaySummary, selectedTradeDay, sourceId, symbol, tradeDetailReload]);

  useEffect(() => {
    if (period !== "day") setSelectedTradeDay(undefined);
  }, [period]);

  useEffect(() => {
    let active = true;
    let reading = false;
    setError(null);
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
          setError(null);
        }
      } catch (caught) {
        if (!active) return;
        if (caught instanceof Error && caught.message === OWNER_SESSION_EXPIRED_MESSAGE) setLoaded(null);
        setError(caught instanceof Error ? caught.message : "长桥 K 线读取失败");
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
          <VibeSegmentedControl<LongbridgeHoldingCandlePeriod> label="K线周期" options={PERIODS} value={period} onValueChange={setPeriod} />
        </div>
  );
  const currentTradeDetails = tradeDetails?.key === detailKey ? tradeDetails : undefined;
  const plotChart = (
      <div className="holding-candlestick-chart" data-testid="holding-candlestick-chart">
        {realtimeState && onRetryRealtime ? <LongbridgeRealtimeNotice state={realtimeState} retry={onRetryRealtime} sourceId={sourceId} /> : null}
        {error ? <VibeNotice
          actions={current ? (
            <VibeButton disabled={loading} onClick={reload} size="compact" type="button" variant="text">重试</VibeButton>
          ) : null}
          role="alert"
          tone="error"
        >
          {current ? `历史行情更新失败，保留上次数据：${error}` : error}
        </VibeNotice> : null}
        {current ? (
          <div aria-busy={loading}>
            <HoldingCandlestickPlot candles={current.candles} currency={currency}
              key={`${sourceId}:${symbol}:${period}`}
              onSelectDay={period === "day" ? setSelectedTradeDay : undefined}
              period={period} profitColorScheme={profitColorScheme}
              realtimeQuote={quote ?? undefined} symbol={symbol}
              tradeDays={period === "day" ? activeTradeDays.days : undefined}
              trend={current.trend} />
          </div>
        ) : (
          <div className="holding-candlestick-chart__status" role="status">
            <p>{loading ? "正在读取行情…" : "暂时无法显示行情"}</p>
            {!loading ? <VibeButton onClick={reload} size="compact" type="button">重试</VibeButton> : null}
          </div>
        )}
        {current && period === "day" && activeTradeDays.days.length > 0 ? (
          <TradeDayLegend className="holding-candlestick-chart__trade-legend" />
        ) : null}
      </div>
  );
  const tradeDetailsPanel = period === "day" ? <>
        {activeTradeDays.loading && activeTradeDays.days.length === 0 ? (
          <p className="holding-candlestick-chart__trade-note" role="status">正在读取成交标记…</p>
        ) : null}
        {activeTradeDays.error ? (
          <div className="holding-candlestick-chart__trade-note" role="alert">
            <span>成交标记暂不可用，K 线仍可查看：{activeTradeDays.error}</span>
            <VibeButton type="button" variant="text" size="compact"
              onClick={() => setTradeDayReload(value => value + 1)}>重试</VibeButton>
          </div>
        ) : null}
        {!activeTradeDays.error && activeTradeDays.sync?.refreshFailed ? (
          <p className="holding-candlestick-chart__trade-note" role="status">
            成交标记更新失败，沿用上次成功结果。
            <VibeButton type="button" variant="text" size="compact"
              onClick={() => setTradeDayReload(value => value + 1)}>重试</VibeButton>
          </p>
        ) : null}
        {selectedTradeDay && selectedDaySummary ? (
          <section aria-label={`${selectedTradeDay} 成交明细`} className="holding-candlestick-chart__trades">
            <header>
              <strong>{selectedTradeDay} · 成交 {selectedDaySummary.count} 笔</strong>
              <small>交易所时间</small>
            </header>
            {!currentTradeDetails ? (
              <p role="status">正在读取当日成交…</p>
            ) : <>
              {currentTradeDetails.loading ? (
                <p role="status">{currentTradeDetails.trades.length > 0 ? "正在更新当日成交…" : "正在读取当日成交…"}</p>
              ) : null}
              {currentTradeDetails.error ? (
                <p role="alert">{currentTradeDetails.error}
                  <VibeButton type="button" variant="text" size="compact"
                    onClick={() => setTradeDetailReload(value => value + 1)}>重试</VibeButton>
                </p>
              ) : null}
              {!currentTradeDetails.loading && !currentTradeDetails.error && currentTradeDetails.trades.length === 0 ? (
                <p>该日成交明细暂不可用。</p>
              ) : null}
              {currentTradeDetails.trades.length > 0 ? <>
                <ol>
                  {currentTradeDetails.trades.map((trade) => <li key={trade.tradeId}
                    title={`${trade.orderId ? `订单 ${trade.orderId} · ` : ""}成交 ${trade.tradeId}`}>
                    <time dateTime={trade.tradeDoneAt}>{tradeTime.format(new Date(trade.tradeDoneAt))}</time>
                    <span className="trade-side" data-side={trade.side}>
                      {trade.side === "buy" ? "买入" : trade.side === "sell" ? "卖出" : "方向未知"}
                    </span>
                    <span>{formatAssetQuantity(trade.quantity)} @ <AssetFinancialValue unit={trade.currency}>{formatAssetQuantity(trade.price)}</AssetFinancialValue></span>
                    <AssetFinancialValue unit={trade.currency}>{formatAssetQuantity(trade.amount)}</AssetFinancialValue>
                  </li>)}
                </ol>
                {currentTradeDetails.total > currentTradeDetails.trades.length ? (
                  <p>仅展示前 {currentTradeDetails.trades.length} 笔，完整记录可在账户交易记录中分页查看。</p>
                ) : null}
              </> : null}
            </>}
          </section>
        ) : null}
  </> : null;
  if (inline && !expanded) return <section className="inline-candles" aria-label={name + " K线"}>
    <div className="slim-row"><small>{description}</small>
      <VibeButton type="button" aria-label="放大K线" size="compact" variant="text" shape="square" onClick={() => setExpanded(true)}>
        <VibeIcon name="fullscreen" />
      </VibeButton>
    </div>
    {plotChart}
    {periods}
    {tradeDetailsPanel}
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
      {plotChart}
      {tradeDetailsPanel}
    </VibeDialog>
  );
}
