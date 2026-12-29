import { createDailyCashflowTotals, modifiedDietzReturn } from "@/domain/investment-cashflows";
import { decimalCompare, decimalDivide, decimalSubtract } from "@/domain/decimal";
import type { BookPoint, BookRecord } from "@/domain/investment-books";
import {
  createMarketBenchmarkPriceLookup,
  type MarketBenchmarkCandlestick,
  type MarketBenchmarkComparison,
  type MarketBenchmarkSymbol,
} from "@/domain/market-benchmark";

const newYorkDay = new Intl.DateTimeFormat("en-CA", {
  timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit",
});

function settledAt(time: number): number {
  // 日 K 时间可能是开盘时间；保守等到该纽约交易日 21:00 UTC 后才允许使用收盘价。
  return Math.max(time, Date.parse(`${newYorkDay.format(new Date(time))}T21:00:00Z`));
}

type BenchmarkPoint = Pick<BookPoint, "day" | "total" | "netInvestment">;
type BenchmarkInput = {
  candles: Record<MarketBenchmarkSymbol, MarketBenchmarkCandlestick[]>;
  enabledSymbols: MarketBenchmarkSymbol[];
  points: BenchmarkPoint[];
  combinedRatio?(start: string, end: string): string | null;
  records: BookRecord[];
};

/** 独立重算共同起点后的 Modified Dietz，不能对累计资金加权收益率简单相减或相除。 */
export function buildInvestmentBookBenchmarkComparison(input: BenchmarkInput): MarketBenchmarkComparison {
  return prepareInvestmentBookBenchmark(input)();
}

// 历史点、共同起点和指数日 K 在同一区间内不变。当天有行情时单独追加末点。
export function prepareInvestmentBookBenchmark(input: BenchmarkInput) {
  const unavailable = (reason: string): MarketBenchmarkComparison => ({ baselineDay: null, points: [], reason });
  const symbols = [...new Set(input.enabledSymbols)];
  if (!symbols.length) return () => unavailable("请选择市场指数。");
  const prices = new Map(symbols.map(symbol => [
    symbol,
    createMarketBenchmarkPriceLookup(input.candles[symbol], settledAt),
  ]));
  // 账本只有自然日而无观测时刻，统一采用上海当日零点前已收盘价格，不借用盘中或未来日 K。
  const candleAt = (symbol: MarketBenchmarkSymbol, day: string) => {
    const cutoff = Date.parse(`${day}T00:00:00+08:00`);
    return prices.get(symbol)!(cutoff);
  };
  const points = input.points.toSorted((a, b) => a.day.localeCompare(b.day));
  const eligible = (point: BenchmarkPoint) => point.total !== null && point.netInvestment !== null &&
    decimalCompare(point.total, "0") > 0 && symbols.every(symbol => candleAt(symbol, point.day) !== null);
  const baseline = points.find(eligible);
  const insufficient = "所选区间至少需要两个可计算收益率且有指数覆盖的资产日期。";
  if (!baseline) return (latest?: BenchmarkPoint) => unavailable(latest && eligible(latest) ? insufficient
    : "缺少已确认本金与资金归属的资产记录，或指数历史未覆盖所选区间。");
  const baselineCandles = new Map(symbols.map(symbol => [symbol, candleAt(symbol, baseline.day)!]));
  // 多账本由调用方按各自原币计算并折算本金，不能把不同币种的流水直接相加。
  const totals = input.combinedRatio ? null :
    createDailyCashflowTotals(input.records.filter(record => !record.voidedAt), baseline.day, "closing");
  const compare = (point: BenchmarkPoint, ratio = input.combinedRatio) => {
    let assets: string | null = null;
    if (point.netInvestment !== null && point.total !== null) {
      if (point.day === baseline.day) assets = "0";
      else if (ratio) assets = ratio(baseline.day, point.day);
      else if (totals) {
        const flows = totals(point.day);
        const profit = decimalSubtract(decimalSubtract(point.total, baseline.total!), flows.net);
        assets = modifiedDietzReturn(baseline.total!, profit, flows);
      }
    }
    const result: MarketBenchmarkComparison["points"][number] = { day: point.day, assets, ".SPX.US": null, ".NDX.US": null };
    for (const symbol of symbols) {
      const candle = candleAt(symbol, point.day);
      result[symbol] = candle === null ? null : decimalSubtract(decimalDivide(candle.close, baselineCandles.get(symbol)!.close), "1");
    }
    return result;
  };
  const history = points.filter(point => point.day >= baseline.day).map(point => compare(point));
  const count = history.filter(point => point.assets !== null).length;
  return (latest?: BenchmarkPoint, ratio?: BenchmarkInput["combinedRatio"]): MarketBenchmarkComparison => {
    const last = latest && compare(latest, ratio);
    if (count + (last?.assets != null ? 1 : 0) < 2) return unavailable(insufficient);
    // 整个区间只有一根可用日 K 时保留休市沿用口径，但不能将旧价解释为指数持平。
    const carriedFrom: MarketBenchmarkComparison["carriedFrom"] = {};
    const end = last ?? history.at(-1)!;
    for (const [symbol, first] of baselineCandles) {
      if (candleAt(symbol, end.day) === first) carriedFrom[symbol] = newYorkDay.format(new Date(first.time));
    }
    return { baselineDay: baseline.day, points: last ? [...history, last] : history, reason: null, carriedFrom };
  };
}
