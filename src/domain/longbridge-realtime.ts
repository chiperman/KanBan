import {
  decimalAdd,
  decimalCompare,
  decimalDivide,
  decimalMultiply,
  decimalSubtract,
} from "@/domain/decimal";
import { convertCurrencyAmount } from "@/domain/valuation";
import { revalueLongbridgeSnapshot } from "@/domain/longbridge-valuation";
import { isLongbridgeQuoteHolding } from "@/domain/longbridge-symbols";
import { isIsoInstant, isRecord } from "@/shared/guards";
import type { AssetHolding, AssetQuoteSession, AssetSnapshot } from "@/domain/assets";
import type { AssetSourceSummary } from "@/domain/asset-sources";

export interface LongbridgeRealtimeQuote {
  symbol: string;
  last_done: string;
  open?: string;
  high?: string;
  low?: string;
  volume?: string | number;
  turnover?: string;
  prev_close?: string;
  timestamp?: number | string;
  trade_status?: string;
  trade_session?: string | number;
}

export function longbridgeQuotePrice(value: unknown): string | null {
  return typeof value === "string" && /^\d+(?:\.\d+)?$/.test(value) ? value : null;
}

export function parseLongbridgeRealtimeQuote(value: unknown): LongbridgeRealtimeQuote | null {
  if (!isRecord(value) || typeof value.symbol !== "string" || !value.symbol.trim()) return null;
  const price = longbridgeQuotePrice(value.last_done);
  if (price === null) return null;
  const { prev_close, trade_session, trade_status, ...fields } = value;
  const previousClose = longbridgeQuotePrice(prev_close);
  return {
    ...fields, symbol: value.symbol, last_done: price,
    ...(previousClose !== null && { prev_close: previousClose }),
    ...((typeof trade_session === "string" || typeof trade_session === "number") && { trade_session }),
    ...(typeof trade_status === "string" && { trade_status }),
  };
}

const END_OF_FOUR_DIGIT_YEARS = Date.UTC(10000, 0, 1);

/** serve uses RFC3339; the OpenAPI protocol also accepts Unix seconds. */
export function longbridgeQuoteTime(raw: unknown): number | null {
  let milliseconds: number;
  if (typeof raw === "number" || (typeof raw === "string" && /^\d+(?:\.\d+)?$/.test(raw))) {
    milliseconds = Math.trunc(Number(raw) * 1_000);
  } else if (typeof raw === "string") {
    const instant = raw.replace(/(\.\d{3})\d+(?=Z|[+-])/, "$1");
    if (!isIsoInstant(instant)) return null;
    milliseconds = Date.parse(instant);
  } else return null;
  return milliseconds > 0 && milliseconds < END_OF_FOUR_DIGIT_YEARS ? milliseconds : null;
}

/** 同时刻优先保留首个报价，但不能据此认定交易时段。 */
export function latestLongbridgeSessionQuote<T extends { timestamp?: string | number }>(
  candidates: readonly (T | null)[],
) {
  let latest: { quote: T; time: number; ambiguous: boolean } | null = null;
  for (const quote of candidates) {
    if (!quote) continue;
    const time = longbridgeQuoteTime(quote.timestamp);
    if (time === null) continue;
    if (!latest || time > latest.time) latest = { quote, time, ambiguous: false };
    else if (time === latest.time) latest.ambiguous = true;
  }
  return latest;
}

export function longbridgeQuoteSession(raw: unknown): AssetQuoteSession {
  switch (String(raw).toLowerCase()) {
    case "0": case "intraday": case "regular": return "regular";
    case "1": case "pre": case "pre-market": return "pre-market";
    case "2": case "post": case "post-market": return "post-market";
    case "3": case "overnight": return "overnight";
    default: return "unknown";
  }
}

/** Reference prices may only be reused within the same session and date. */
export function longbridgeQuotePeriod(quote: LongbridgeRealtimeQuote): string {
  const time = longbridgeQuoteTime(quote.timestamp);
  return longbridgeQuoteSession(quote.trade_session) + ":" + (time === null ? "" : new Date(time).toISOString().slice(0, 10));
}

function sameQuotePeriod(session: AssetQuoteSession, time: number, previousSession: AssetQuoteSession | undefined, previousTime: number | null) {
  return session !== "unknown" && session === previousSession && previousTime !== null &&
    Math.floor(time / 86_400_000) === Math.floor(previousTime / 86_400_000);
}

export function mergeLongbridgeQuote(
  previous: LongbridgeRealtimeQuote | undefined,
  incoming: LongbridgeRealtimeQuote,
  origin: "push" | "snapshot",
): LongbridgeRealtimeQuote | null {
  const time = longbridgeQuoteTime(incoming.timestamp);
  if (time === null) return null;
  if (!previous || previous.symbol !== incoming.symbol) return incoming;
  const previousTime = longbridgeQuoteTime(previous.timestamp);
  if (previousTime === null) return incoming;
  const samePeriod = sameQuotePeriod(longbridgeQuoteSession(incoming.trade_session), time,
    longbridgeQuoteSession(previous.trade_session), previousTime);
  if (origin === "snapshot" && time <= previousTime) {
    return samePeriod && previous.prev_close === undefined && incoming.prev_close !== undefined
      ? { ...previous, prev_close: incoming.prev_close } : null;
  }
  if (time < previousTime) return null;
  return samePeriod && incoming.prev_close === undefined && previous.prev_close !== undefined
    ? { ...incoming, prev_close: previous.prev_close } : incoming;
}

export type ReceivedQuote = { quote: LongbridgeRealtimeQuote; observedAt: string };

export function longbridgeHoldingQuoteTimes(holding: AssetHolding, quote: LongbridgeRealtimeQuote, symbol = holding.symbol) {
  if (quote.symbol !== symbol || longbridgeQuotePrice(quote.last_done) === null) return null;
  const time = longbridgeQuoteTime(quote.timestamp);
  const currentTime = longbridgeQuoteTime(holding.quoteEvidence?.quotedAt);
  if (time === null || (currentTime !== null && time < currentTime)) return null;
  return { time, currentTime };
}

export function applyLongbridgeRealtimeQuotes<T extends Pick<AssetSourceSummary, "kind" | "snapshot">>(
  source: T,
  quotes: ReadonlyMap<string, ReceivedQuote>,
): T {
  if (source.kind !== "longbridge" || !quotes.size) return source;
  const { snapshot } = source;
  const priced = repriceSecurities(snapshot, quotes, holding => holding.symbol);
  if (!priced) return source;
  const valued = revalueLongbridgeSnapshot({ ...snapshot, holdings: priced.holdings });
  return {
    ...source,
    snapshot: {
      ...valued,
      total: { ...snapshot.total, amount: priced.amount },
      longbridgeValuation: { ...valued.longbridgeValuation,
        basis: priced.adjusted ? "latest-quotes" : snapshot.longbridgeValuation?.basis ?? "reported" },
    },
  };
}

// Only the change in comparable market values affects the account total.
// The caller retains its own account identity, balance evidence and sync time.
export function repriceSecurities(
  snapshot: AssetSnapshot,
  quotes: ReadonlyMap<string, ReceivedQuote>,
  symbolFor: (holding: AssetHolding) => string | null,
) {
  let amount = snapshot.total.amount;
  let adjusted = false;
  let holdings: AssetHolding[] | undefined;
  for (const [index, current] of snapshot.holdings.entries()) {
    if (!isLongbridgeQuoteHolding(current)) continue;
    const symbol = symbolFor(current);
    if (!symbol) continue;
    const received = quotes.get(symbol);
    if (!received) continue;
    const { quote, observedAt } = received;
    const times = longbridgeHoldingQuoteTimes(current, quote, symbol);
    if (!times) continue;
    const { time, currentTime } = times;

    const quotedAt = new Date(time).toISOString();
    const session = longbridgeQuoteSession(quote.trade_session);
    const samePeriod = sameQuotePeriod(session, time, current.quoteEvidence?.session, currentTime);
    const next = valueQuotedHolding(current, snapshot, quote, { session, quotedAt, observedAt, samePeriod });
    holdings ??= [...snapshot.holdings];
    holdings[index] = next;

    const previous = current.sourceMarketValue;
    const updated = next.sourceMarketValue;
    if (previous?.currency === snapshot.total.currency && updated?.currency === snapshot.total.currency) {
      amount = decimalAdd(amount, decimalSubtract(updated.amount, previous.amount));
      adjusted = true;
    }
  }
  return holdings && { holdings, amount, adjusted };
}

function valueQuotedHolding(
  current: AssetHolding,
  snapshot: AssetSnapshot,
  quote: LongbridgeRealtimeQuote,
  { session, quotedAt, observedAt, samePeriod }: {
    session: AssetQuoteSession;
    quotedAt: string;
    observedAt: string;
    samePeriod: boolean;
  },
): AssetHolding {
  const price = quote.last_done;
  const marketValue = decimalMultiply(current.quantity, price);
  const sourceMarketValueAmount = convertCurrencyAmount(
    marketValue,
    current.currency,
    snapshot.total.currency,
    snapshot.exchangeRates,
  );
  const platformProfit = current.costPrice === null
    ? current.platformProfit
    : decimalMultiply(current.quantity, decimalSubtract(price, current.costPrice));
  const previousClose = longbridgeQuotePrice(quote.prev_close) ??
    (samePeriod ? longbridgeQuotePrice(current.previousClose?.amount) : null);
  const changePercent = previousClose === null || decimalCompare(previousClose, "0") === 0
    ? null
    : decimalMultiply(decimalDivide(decimalSubtract(price, previousClose), previousClose), "100");
  const valuation = sourceMarketValueAmount === null
    ? { status: "unvalued" as const, reason: "缺少实时行情折算汇率" }
    : { status: "valued" as const, priceSource: "Longbridge serve 行情", pricedAt: quotedAt };

  return {
    ...current,
    currentPrice: { amount: price, currency: current.currency },
    marketValue,
    sourceMarketValue: sourceMarketValueAmount === null
      ? null
      : { amount: sourceMarketValueAmount, currency: snapshot.total.currency },
    previousClose: previousClose === null
      ? null
      : { amount: previousClose, currency: current.currency },
    platformProfit,
    changePercent,
    quoteEvidence: {
      session,
      quotedAt,
      observedAt,
      freshness: "current" as const,
      delivery: "unknown" as const,
      provider: {
        name: "longbridge",
        tradeStatus: quote.trade_status ?? null,
      },
    },
    valuation,
  };
}
