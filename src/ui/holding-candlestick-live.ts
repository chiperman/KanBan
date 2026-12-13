import { decimalCompare } from "@/domain/decimal";
import { longbridgeMarketDay } from "@/domain/longbridge-symbols";
import { longbridgeHoldingQuoteTimes, longbridgeQuotePrice, longbridgeQuoteSession, longbridgeQuoteTime, type LongbridgeRealtimeQuote } from "@/domain/longbridge-realtime";
import type { AssetHolding, LongbridgeHoldingCandlePeriod, LongbridgeHoldingCandlestick, LongbridgeHoldingTrendPoint } from "@/server/ports";

export interface HoldingChartData {
  candles: LongbridgeHoldingCandlestick[];
  trend: LongbridgeHoldingTrendPoint[];
  receivedAt: number;
  quoteAt?: number;
}

/** 按交易所日期对齐周期，不用浏览器本地日期划分周/月/年。 */
export function holdingCandleBucket(symbol: string, period: LongbridgeHoldingCandlePeriod, time: number): string {
  if (period === "min-1" || period === "five-day") return String(Math.floor(time / (period === "min-1" ? 60_000 : 300_000)));
  const day = longbridgeMarketDay(symbol, time);
  if (period === "year") return day.slice(0, 4);
  if (period === "month") return day.slice(0, 7);
  if (period === "week") {
    const monday = new Date(`${day}T00:00:00Z`);
    monday.setUTCDate(monday.getUTCDate() - (monday.getUTCDay() + 6) % 7);
    return monday.toISOString().slice(0, 10);
  }
  return day;
}

export function chartDecimal(value: unknown): string | null {
  const price = longbridgeQuotePrice(value);
  return price !== null && Number.isFinite(Number(price)) ? price : null;
}

function quoteField(value: unknown): string | null {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? String(value) : chartDecimal(value);
}

export function holdingChartQuote(holding: AssetHolding, quote?: LongbridgeRealtimeQuote): LongbridgeRealtimeQuote | null {
  if (!quote || quote.symbol !== holding.symbol || chartDecimal(quote.last_done) === null) return null;
  if (longbridgeHoldingQuoteTimes(holding, quote)) return quote;
  const { currentPrice, previousClose, currency, quoteEvidence: evidence } = holding;
  if (evidence?.freshness !== "current" || !evidence.quotedAt || longbridgeQuoteTime(evidence.quotedAt) === null ||
      currentPrice?.currency !== currency || chartDecimal(currentPrice.amount) === null) return null;
  return {
    symbol: holding.symbol,
    last_done: currentPrice.amount,
    timestamp: evidence.quotedAt,
    trade_session: evidence.session,
    prev_close: evidence.session === "regular" && previousClose?.currency === currency ? previousClose.amount : undefined,
  };
}

export function holdingQuotePeriod(data: HoldingChartData, period: LongbridgeHoldingCandlePeriod, quote: LongbridgeRealtimeQuote) {
  const time = longbridgeQuoteTime(quote.timestamp);
  if (time === null || longbridgeQuoteSession(quote.trade_session) !== "regular" || time < (data.quoteAt ?? 0)) return null;
  const last = period === "five-day" ? data.trend.at(-1) : data.candles.at(-1);
  if (!last) return null;
  const lastTime = Date.parse(last.time);
  if (!Number.isFinite(lastTime) || time < lastTime) return null;
  const bucket = holdingCandleBucket(quote.symbol, period, time);
  const missing = holdingCandleBucket(quote.symbol, period, lastTime) !== bucket;
  return { time, last, missingKey: missing ? `${period}:${bucket}` : null };
}

/** 只投影已存在的当前周期；缺失周期交给历史接口，不用报价猜开盘和成交量。 */
export function applyHoldingChartQuote(data: HoldingChartData, period: LongbridgeHoldingCandlePeriod, quote: LongbridgeRealtimeQuote): HoldingChartData {
  const target = holdingQuotePeriod(data, period, quote);
  if (!target || target.missingKey || chartDecimal(quote.last_done) === null) return data;
  const { time, last } = target;
  if (period === "five-day") return { ...data, quoteAt: time, trend: [...data.trend.slice(0, -1), { time: last.time, price: quote.last_done }] };
  const candle = data.candles.at(-1)!;
  const daily = period === "day";
  const open = daily ? quoteField(quote.open) ?? candle.open : candle.open;
  let { high, low } = candle;
  for (const price of [open, quote.last_done]) {
    if (decimalCompare(price, high) > 0) high = price;
    if (decimalCompare(price, low) < 0) low = price;
  }
  if (period !== "min-1") {
    const dayHigh = quoteField(quote.high);
    const dayLow = quoteField(quote.low);
    if (dayHigh !== null && decimalCompare(dayHigh, high) > 0) high = dayHigh;
    if (dayLow !== null && decimalCompare(dayLow, low) < 0) low = dayLow;
  }
  return {
    ...data, quoteAt: time,
    candles: [...data.candles.slice(0, -1), {
      ...candle,
      open,
      high,
      low,
      close: quote.last_done,
      // 日内累计量不能充当分钟或周/月/年成交量；跨周期后补回真实 OHLCV。
      volume: daily ? quoteField(quote.volume) ?? "" : "",
      turnover: daily ? quoteField(quote.turnover) ?? "" : "",
    }],
  };
}
