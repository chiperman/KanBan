import type {
  AssetCashBalance,
  AssetExchangeRate,
  AssetHolding,
  AssetSnapshot,
  AssetQuoteEvidence,
  FormalSettlementCandleReader,
  FormalSettlementDailyCandle,
  LongbridgeHoldingCandlestick,
  LongbridgeHoldingCandlestickReader,
  LongbridgeHoldingCandlestickPeriod,
  LongbridgeHoldingTrendPoint,
  LongbridgeBenchmarkCandlestick,
  LongbridgeBenchmarkCandlestickReader,
  LongbridgeBenchmarkSymbol,
} from "@/server/ports";
import { requireSourceConnection } from "../../sdk/longbridge-connection";
import type { LongbridgeQuote, LongbridgeQuotePoint } from "./longbridge-market-types";
import {
  decimalAdd,
  decimalCompare,
  decimalDivide,
  decimalMultiply,
} from "@/domain/decimal";
import {
  isLongbridgeQuoteHolding,
  isLongbridgeUsOptionSymbol,
  longbridgeMarketDay,
  supportsLongbridgeCandlesticks,
} from "@/domain/longbridge-symbols";
import { compareSourceHoldingValue } from "../../sdk/valuation-policy";
import type { LongbridgeServeMarketData } from "./longbridge-serve-market-data";
import { revalueLongbridgeSnapshot } from "@/domain/longbridge-valuation";
import { latestLongbridgeSessionQuote, longbridgeQuotePrice, longbridgeQuoteTime } from "@/domain/longbridge-realtime";

export { isLongbridgeUsOptionSymbol } from "@/domain/longbridge-symbols";

type JsonRecord = Record<string, unknown>;

function record(value: unknown): JsonRecord {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new Error("长桥响应格式无效");
  }
  return value as JsonRecord;
}

function text(value: unknown, field: string): string {
  if (typeof value !== "string" || value.length === 0) {
    throw new Error(`长桥响应缺少 ${field}`);
  }
  return value;
}

function optionalText(value: unknown): string | null {
  return typeof value === "string" && value.length > 0 ? value : null;
}

function optionalUnixSecondsIso(value: unknown, field: string): string | null {
  if (value === undefined || value === null || value === "") return null;
  const seconds =
    typeof value === "number" && Number.isSafeInteger(value)
      ? value
      : typeof value === "string" && /^\d+$/.test(value)
        ? Number(value)
        : Number.NaN;
  const milliseconds = Number.isSafeInteger(seconds) ? longbridgeQuoteTime(seconds) : null;
  if (milliseconds === null) {
    throw new Error(`长桥响应 ${field} 格式无效`);
  }
  return new Date(milliseconds).toISOString();
}

function safeQuoteTimestamp(value: unknown): string | null {
  const time = longbridgeQuoteTime(value);
  return time === null ? null : new Date(time).toISOString();
}

function hasNewerQuote(previous: string | null | undefined, incoming: string | null | undefined) {
  if (!previous) return false;
  const time = longbridgeQuoteTime(previous);
  return time !== null && time > (longbridgeQuoteTime(incoming) ?? 0);
}

function latestQuotesBySymbol(quotes: readonly LongbridgeQuote[]) {
  const latest = new Map<string, LongbridgeQuoteSelection & { prevClose: string | null }>();
  for (const quote of quotes) {
    if (isLongbridgeUsOptionSymbol(quote.symbol)) continue;
    const selected = selectLongbridgeQuote(quote);
    if (!selected || hasNewerQuote(latest.get(quote.symbol)?.quotedAt, selected.quotedAt)) continue;
    latest.set(quote.symbol, { ...selected, prevClose: longbridgeQuotePrice(quote.prevClose) });
  }
  return latest;
}

type LongbridgeQuoteSession = Exclude<
  AssetQuoteEvidence["session"],
  "crypto-24h"
>;

interface LongbridgeQuoteSelection {
  price: string;
  session: LongbridgeQuoteSession;
  quotedAt: string | null;
  delivery: "delayed" | "unknown";
  tradeStatus: string | null;
}

function longbridgeQuoteCandidate(session: LongbridgeQuoteSession, point?: LongbridgeQuotePoint | null) {
  return point && longbridgeQuotePrice(point.lastDone) !== null
    ? { price: point.lastDone, timestamp: point.timestamp, session }
    : null;
}

export function selectLongbridgeQuote(
  quote: LongbridgeQuote,
): LongbridgeQuoteSelection | null {
  const tradeStatus = typeof quote.tradeStatus === "string" ? quote.tradeStatus : null;
  const delivery = quote.delivery === "delayed" ? "delayed" : "unknown";
  const primary = longbridgeQuoteCandidate("regular", quote);
  const latest = latestLongbridgeSessionQuote([
    tradeStatus === "NORMAL" ? primary : null,
    longbridgeQuoteCandidate("pre-market", quote.preMarketQuote),
    longbridgeQuoteCandidate("post-market", quote.postMarketQuote),
    longbridgeQuoteCandidate("overnight", quote.overnightQuote),
  ]);
  if (latest) {
    return {
      price: latest.quote.price,
      session: latest.ambiguous ? "unknown" : latest.quote.session,
      quotedAt: new Date(latest.time).toISOString(),
      delivery,
      tradeStatus,
    };
  }
  if (!primary) return null;
  const quotedAt = safeQuoteTimestamp(primary.timestamp);
  if (primary.timestamp != null && quotedAt === null) return null;
  return { price: primary.price, session: "unknown", quotedAt, delivery, tradeStatus };
}

function quoteEvidence(
  selection: LongbridgeQuoteSelection,
  observedAt: string,
): AssetQuoteEvidence {
  return {
    session: selection.session,
    quotedAt: selection.quotedAt,
    observedAt,
    freshness: "current",
    delivery: selection.delivery,
    provider: {
      name: "longbridge",
      tradeStatus: selection.tradeStatus,
    },
  };
}

function listFromPage(page: unknown): JsonRecord[] {
  const root = record(page);
  if (Array.isArray(root.data)) return root.data.map(record);
  const data =
    typeof root.data === "object" && root.data !== null
      ? record(root.data)
      : root;
  const direct = Array.isArray(data.list) ? data.list : null;
  if (direct) {
    return direct.flatMap((entry) => {
      const item = record(entry);
      const nested = Array.isArray(item.stock_info)
        ? item.stock_info
        : Array.isArray(item.fund_info)
          ? item.fund_info
        : Array.isArray(item.positions)
          ? item.positions
          : null;
      return nested ? nested.map(record) : [item];
    });
  }
  const channels = Array.isArray(data.channels) ? data.channels : [];
  return channels.flatMap((channel) => {
    const value = record(channel);
    const entries = Array.isArray(value.positions)
      ? value.positions
      : Array.isArray(value.stock_info)
        ? value.stock_info
        : Array.isArray(value.fund_info)
          ? value.fund_info
        : [];
    return entries.map(record);
  });
}

function decimalText(value: unknown, field: string): string {
  if (
    typeof value === "string" &&
    /^\d+(?:\.\d+)?$/.test(value) &&
    Number(value) > 0
  ) {
    return value;
  }
  if (typeof value === "number" && Number.isFinite(value) && value > 0) {
    return String(value);
  }
  throw new Error(`长桥响应 ${field} 格式无效`);
}

function mapLongbridgeExchangeRates(
  values: unknown[],
  observedAt: string,
): AssetExchangeRate[] {
  return values.map((value) => {
    const rate = record(value);
    return {
      // Longbridge 的 average_rate 单位是 base_currency / other_currency，
      // 即一单位 other_currency 可换得多少 base_currency。
      baseCurrency: text(rate.other_currency, "other_currency"),
      quoteCurrency: text(rate.base_currency, "base_currency"),
      rate: decimalText(rate.average_rate, "average_rate"),
      source: "Longbridge 官方账户汇率",
      observedAt,
    };
  });
}

function convertLongbridgeAmount(
  amount: string,
  from: string,
  to: string,
  rates: AssetExchangeRate[],
): string | null {
  if (from === to) return amount;
  const direct = rates.find(
    (rate) => rate.baseCurrency === from && rate.quoteCurrency === to,
  );
  if (direct) return decimalMultiply(amount, direct.rate);
  const inverse = rates.find(
    (rate) => rate.baseCurrency === to && rate.quoteCurrency === from,
  );
  return inverse ? decimalDivide(amount, inverse.rate) : null;
}

export function mapLongbridgeSnapshot(input: {
  accountPages: unknown[];
  positionPages: unknown[];
  syncedAt: string;
  quotes?: LongbridgeQuote[];
  exchangeRates?: unknown[];
}): AssetSnapshot {
  const account = listFromPage(input.accountPages[0] ?? {}).at(0);
  if (!account) throw new Error("长桥账户预览为空");
  const accountCurrency = text(account.currency, "currency");
  const quotes = latestQuotesBySymbol(input.quotes ?? []);
  const exchangeRates = mapLongbridgeExchangeRates(
    input.exchangeRates ?? [],
    input.syncedAt,
  );
  const positionHoldings: AssetHolding[] = input.positionPages
    .flatMap(listFromPage)
    .map((item) => {
      const symbol = text(item.symbol, "symbol");
      const quantity = text(item.quantity ?? item.holding_units, "quantity");
      const nativePrice = optionalText(item.current_net_asset_value);
      const selectedQuote = quotes.get(symbol);
      const price = nativePrice ?? selectedQuote?.price ?? null;
      const currency = text(item.currency, "currency");
      const marketValue =
        price ? decimalMultiply(quantity, price) : optionalText(item.market_value);
      const sourceAmount =
        marketValue === null
          ? null
          : convertLongbridgeAmount(
              marketValue,
              currency,
              accountCurrency,
              exchangeRates,
            );
      const pricedAt = nativePrice
        ? optionalUnixSecondsIso(
            item.net_asset_value_day,
            "net_asset_value_day",
          ) ?? input.syncedAt
        : selectedQuote
          ? selectedQuote.quotedAt ?? input.syncedAt
        : input.syncedAt;
      const priceSource = nativePrice
        ? "Longbridge 基金净值"
        : selectedQuote
          ? "Longbridge 行情"
        : optionalText(item.market_value)
          ? "Longbridge 账户估值"
          : null;
      return {
        symbol,
        name: text(item.symbol_name ?? item.name ?? item.fund_name, "symbol_name"),
        quantity,
        currency,
        assetClass: "securities" as const,
        currentPrice: price ? { amount: price, currency } : null,
        ...(nativePrice === null && selectedQuote
          ? { quoteEvidence: quoteEvidence(selectedQuote, input.syncedAt) }
          : {}),
        previousClose: selectedQuote?.prevClose ? { amount: selectedQuote.prevClose, currency } : null,
        marketValue,
        sourceMarketValue:
          sourceAmount === null
            ? null
            : { amount: sourceAmount, currency: accountCurrency },
        valuation:
          sourceAmount !== null && priceSource
            ? { status: "valued" as const, priceSource, pricedAt }
            : marketValue === null && isLongbridgeUsOptionSymbol(symbol)
              ? {
                  status: "quote-unavailable" as const,
                  reason: "Longbridge Open API 未接入期权行情",
                }
            : {
                status: "unvalued" as const,
                reason: marketValue === null
                  ? "Longbridge 未返回可靠价格"
                  : `缺少 ${currency}/${accountCurrency} 来源汇率`,
              },
        costPrice: optionalText(item.cost_price ?? item.cost_net_asset_value),
        platformProfit: optionalText(
          item.unrealized_pl ?? item.platform_profit,
        ),
        changePercent:
          optionalText(item.change_rate ?? item.change_percent),
      };
    });
  const totalCash = optionalText(account.total_cash);
  const cashBalances: AssetCashBalance[] = (
    Array.isArray(account.cash_infos) ? account.cash_infos : []
  )
    .map((value) => {
      const cash = record(value);
      const availableCash = text(cash.available_cash, "available_cash");
      const frozenCash = text(cash.frozen_cash, "frozen_cash");
      return {
        amount: decimalAdd(availableCash, frozenCash),
        availableCash,
        currency: text(cash.currency, "currency"),
        frozenCash,
        settlingCash: text(cash.settling_cash, "settling_cash"),
        withdrawCash: text(cash.withdraw_cash, "withdraw_cash"),
      };
    })
    .filter(({ amount }) => decimalCompare(amount, "0") !== 0);
  const cashHoldings: AssetHolding[] = totalCash === null
    ? []
    : [{
        symbol: `CASH.${accountCurrency}`,
        name: "账户现金",
        sourceAsset: `cash:${accountCurrency}`,
        quantity: totalCash,
        currency: accountCurrency,
        assetClass: "cash",
        ...(cashBalances.length > 0 ? { cashBalances } : {}),
        currentPrice: { amount: "1", currency: accountCurrency },
        previousClose: null,
        marketValue: totalCash,
        sourceMarketValue: {
          amount: totalCash,
          currency: accountCurrency,
        },
        valuation: {
          status: "valued",
          priceSource: "Longbridge 账户现金总额",
          pricedAt: input.syncedAt,
        },
        costPrice: null,
        platformProfit: null,
        changePercent: null,
      }];
  const holdings = [...positionHoldings, ...cashHoldings]
    .sort(compareSourceHoldingValue);
  const reportedTotal = {
    amount: text(account.net_assets, "net_assets"),
    currency: accountCurrency,
  };
  return revalueLongbridgeSnapshot({
    total: reportedTotal,
    longbridgeValuation: { basis: "reported", reportedTotal, reportedAt: input.syncedAt },
    holdings,
    exchangeRates,
    syncedAt: input.syncedAt,
  });
}

function valuePositionQuote(
  holding: AssetHolding,
  snapshot: AssetSnapshot,
  price: string,
  evidence: AssetQuoteEvidence,
  previousClose: AssetHolding["previousClose"],
  retainedValuation?: AssetHolding["valuation"],
): AssetHolding {
  const marketValue = decimalMultiply(holding.quantity, price);
  const currency = snapshot.total.currency;
  const amount = convertLongbridgeAmount(marketValue, holding.currency, currency, snapshot.exchangeRates);
  return {
    ...holding,
    currentPrice: { amount: price, currency: holding.currency },
    quoteEvidence: evidence,
    previousClose,
    marketValue,
    sourceMarketValue: amount === null ? null : { amount, currency },
    valuation: amount === null
      ? { status: "unvalued", reason: `缺少 ${holding.currency}/${currency} 来源汇率` }
      : retainedValuation?.status === "valued"
        ? retainedValuation
        : { status: "valued", priceSource: "Longbridge 行情", pricedAt: evidence.quotedAt ?? evidence.observedAt },
  };
}

function usableQuoteEvidence(holding: AssetHolding) {
  return holding.currentPrice?.currency === holding.currency && holding.quoteEvidence?.freshness !== "unavailable"
    ? holding.quoteEvidence
    : undefined;
}

export function snapshotWithQuotes(
  snapshot: AssetSnapshot,
  quotes: LongbridgeQuote[],
  syncedAt: string,
): AssetSnapshot {
  const bySymbol = latestQuotesBySymbol(quotes);
  return revalueLongbridgeSnapshot({
    ...snapshot,
    syncedAt,
    holdings: snapshot.holdings.map<AssetHolding>((holding) => {
      if (!isLongbridgeQuoteHolding(holding)) return holding;
      const selectedQuote = bySymbol.get(holding.symbol);
      const evidence = usableQuoteEvidence(holding);
      if (!selectedQuote || hasNewerQuote(evidence?.quotedAt, selectedQuote.quotedAt)) {
        return evidence?.freshness === "current"
          ? { ...holding, quoteEvidence: { ...evidence, freshness: "retained" } }
          : holding;
      }
      return valuePositionQuote(
        holding, snapshot, selectedQuote.price, quoteEvidence(selectedQuote, syncedAt),
        selectedQuote.prevClose ? { amount: selectedQuote.prevClose, currency: holding.currency } : null,
      );
    }).sort(compareSourceHoldingValue),
  });
}

/**
 * 完整持仓刷新已成功时，单标的报价仍可能因权限或供应商部分响应缺失。
 * 保留最后一份可核验报价，并明确其不是本次确认的报价。
 */
export function snapshotRetainingMissingQuotes(
  snapshot: AssetSnapshot,
  previous: AssetSnapshot,
): AssetSnapshot {
  const key = (holding: AssetHolding) => JSON.stringify([holding.symbol, holding.currency]);
  const previousQuotes = new Map<string, AssetHolding>();
  for (const holding of previous.holdings) {
    const evidence = usableQuoteEvidence(holding);
    if (!evidence || !isLongbridgeQuoteHolding(holding)) continue;
    const id = key(holding);
    if (!hasNewerQuote(previousQuotes.get(id)?.quoteEvidence?.quotedAt, evidence.quotedAt)) {
      previousQuotes.set(id, holding);
    }
  }
  return revalueLongbridgeSnapshot({
    ...snapshot,
    holdings: snapshot.holdings.map<AssetHolding>((holding) => {
      if (!isLongbridgeQuoteHolding(holding) || (holding.currentPrice && !holding.quoteEvidence)) return holding;
      const retained = previousQuotes.get(key(holding));
      if (!retained?.currentPrice || !retained.quoteEvidence) return holding;
      const evidence = usableQuoteEvidence(holding);
      if (evidence && !hasNewerQuote(retained.quoteEvidence.quotedAt, evidence.quotedAt)) return holding;
      return valuePositionQuote(
        holding, snapshot, retained.currentPrice.amount, { ...retained.quoteEvidence, freshness: "retained" },
        retained.previousClose?.currency === holding.currency ? retained.previousClose : null,
        retained.valuation,
      );
    }).sort(compareSourceHoldingValue),
  });
}

/** 正式日结只读取 Longbridge 官方日 K 的常规盘数据，绝不使用实时/盘后报价。 */
export class ServeLongbridgeFormalSettlementCandleReader
  implements FormalSettlementCandleReader
{
  constructor(private readonly market: { credentialReference(): string } & Pick<LongbridgeServeMarketData, "readDailyCandles">) {}

  async readDailyCandles(input: {
    source: import("@/server/ports").AssetSourceSummary;
    symbols: string[];
  }): Promise<FormalSettlementDailyCandle[]> {
    if (input.source.kind !== "longbridge") {
      throw new Error(`正式日结不支持证券来源类型：${input.source.kind}`);
    }
    requireSourceConnection(input.source, this.market.credentialReference());
    const candles = await this.market.readDailyCandles(input.symbols);
    return candles.map((candle) => ({
      symbol: candle.symbol,
      close: candle.close,
      timestamp: optionalUnixSecondsIso(candle.timestamp, "dailyCandle.timestamp")
        ?? (() => {
          throw new Error("长桥日 K 缺少时间");
        })(),
      tradeSession: candle.tradeSession,
    }));
  }
}

const LONG_BRIDGE_FIVE_DAY_TREND_COUNT = 1_000;

const LONG_BRIDGE_CANDLE_COUNTS: Record<LongbridgeHoldingCandlestickPeriod, number> = {
  day: 120,
  week: 104,
  month: 120,
  year: 30,
  "min-1": 240,
};

function candleValue(value: unknown, field: string): string {
  if (typeof value !== "string" || !/^\d+(?:\.\d+)?$/.test(value)) {
    throw new Error(`长桥 K 线 ${field} 格式无效`);
  }
  return value;
}

function orderedHoldingHistory<T extends { time: string }>(points: T[]): T[] {
  const byTime = new Map<string, T>();
  for (const point of points) byTime.set(point.time, point);
  return [...byTime.values()].sort((a, b) => a.time < b.time ? -1 : a.time > b.time ? 1 : 0);
}

function latestFiveTradingDayTrend(
  points: LongbridgeHoldingTrendPoint[],
  symbol: string,
): LongbridgeHoldingTrendPoint[] {
  const sorted = orderedHoldingHistory(points);
  const days = new Set<string>();
  for (let i = sorted.length - 1; i >= 0; i--) {
    days.add(longbridgeMarketDay(symbol, Date.parse(sorted[i].time)));
    if (days.size > 5) return sorted.slice(i + 1);
  }
  return sorted;
}

/**
 * 单标的行情读取与日结读取分离：前者仅按需读取当前持仓，始终使用常规盘与未复权。
 */
export class ServeLongbridgeHoldingCandlestickReader
  implements LongbridgeHoldingCandlestickReader
{
  constructor(private readonly market: { credentialReference(): string } & Pick<LongbridgeServeMarketData, "readCandlesticks" | "readFiveDayTrend">) {}

  async readCandlesticks(input: {
    source: import("@/server/ports").AssetSourceSummary;
    symbol: string;
    period: LongbridgeHoldingCandlestickPeriod;
  }): Promise<LongbridgeHoldingCandlestick[]> {
    if (input.source.kind !== "longbridge") {
      throw new Error(`K 线不支持证券来源类型：${input.source.kind}`);
    }
    requireSourceConnection(input.source, this.market.credentialReference());
    if (!supportsLongbridgeCandlesticks(input.symbol)) {
      throw new Error("该持仓暂不支持查看 K 线");
    }
    const candles = await this.market.readCandlesticks(
      input.symbol,
      input.period,
      LONG_BRIDGE_CANDLE_COUNTS[input.period],
    );
    return orderedHoldingHistory(candles.map((candle) => ({
      time: optionalUnixSecondsIso(candle.timestamp, "candlestick.timestamp")
        ?? (() => { throw new Error("长桥 K 线缺少时间"); })(),
      open: candleValue(candle.open, "open"),
      high: candleValue(candle.high, "high"),
      low: candleValue(candle.low, "low"),
      close: candleValue(candle.close, "close"),
      volume: candleValue(candle.volume, "volume"),
      turnover: candleValue(candle.turnover, "turnover"),
    })));
  }

  async readFiveDayTrend(input: {
    source: import("@/server/ports").AssetSourceSummary;
    symbol: string;
  }): Promise<LongbridgeHoldingTrendPoint[]> {
    if (input.source.kind !== "longbridge") {
      throw new Error(`K线不支持证券来源类型：${input.source.kind}`);
    }
    requireSourceConnection(input.source, this.market.credentialReference());
    if (!supportsLongbridgeCandlesticks(input.symbol)) {
      throw new Error("该持仓暂不支持查看 K 线");
    }
    const points = await this.market.readFiveDayTrend(input.symbol, LONG_BRIDGE_FIVE_DAY_TREND_COUNT);
    return latestFiveTradingDayTrend(points.map((point) => ({
      time: optionalUnixSecondsIso(point.timestamp, "fiveDayTrend.timestamp")
        ?? (() => { throw new Error("长桥近五日走势缺少时间"); })(),
      price: candleValue(point.close, "fiveDayTrend.close"),
    })), input.symbol);
  }
}

const LONGBRIDGE_BENCHMARK_SYMBOLS = new Set<LongbridgeBenchmarkSymbol>([
  ".SPX.US",
  ".NDX.US",
]);

/**
 * 收益分析指数与账户持仓 K 线隔离：只读固定指数的日 K，
 * 使用 CLI serve、常规盘和未复权价格，绝不读取账户资产。
 */
export class ServeLongbridgeBenchmarkCandlestickReader
  implements LongbridgeBenchmarkCandlestickReader
{
  constructor(private readonly market: Pick<LongbridgeServeMarketData, "readCandlesticks">) {}

  async readDailyCandlesticks(input: {
    count: number;
    symbol: LongbridgeBenchmarkSymbol;
  }): Promise<LongbridgeBenchmarkCandlestick[]> {
    if (!LONGBRIDGE_BENCHMARK_SYMBOLS.has(input.symbol)) {
      throw new Error("收益分析不支持该指数。");
    }
    if (!Number.isInteger(input.count) || input.count < 1 || input.count > 1000) {
      throw new Error("长桥指数日 K 数量必须介于 1 到 1000。");
    }
    const candles = await this.market.readCandlesticks(input.symbol, "day", input.count);
    return candles.map((candle) => ({
      close: candleValue(candle.close, "close"),
      time: optionalUnixSecondsIso(candle.timestamp, "benchmark.timestamp")
        ?? (() => { throw new Error("长桥指数日 K 缺少时间。"); })(),
    }));
  }
}
