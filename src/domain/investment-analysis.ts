import { isIsoInstant } from "@/shared/guards";
import { createDayLookup } from "./asset-history";
import type { AssetExchangeRate } from "./assets";
import { shanghaiDay } from "./daily-asset-snapshots";
import { readInvestmentPeriod, type InvestmentIndex, type Period } from "./investment-periods";
import { convertCurrencyAmount, latestReportingRates, type ReportingCurrency } from "./valuation";

export function createAnalysisRates(history: Record<string, AssetExchangeRate[]>, today: string, live: AssetExchangeRate[]) {
  const days = Object.keys(history).filter(day => day < today).sort();
  days.push(today);
  let latest: AssetExchangeRate[] = [];
  const byDay = createDayLookup(days.map(day => {
    const quotes = day === today ? [...live, ...(history[day] ?? [])] : history[day];
    const available = quotes.filter(rate => isIsoInstant(rate.observedAt) && shanghaiDay(rate.observedAt) <= day);
    // 分别更新 USD/CNY 和 USD/HKD，不能让其中一对缺报时抹掉另一对的新报价。
    latest = latestReportingRates([...available, ...latest]);
    return { day, rates: latest.map(rate => ({ ...rate, day: shanghaiDay(rate.observedAt) })) };
  }));
  return (day: string) => byDay(day)?.rates ?? [];
}

export function readPerformancePeriod(
  indexes: InvestmentIndex[], period: Period, unit: ReportingCurrency, ratesOn: ReturnType<typeof createAnalysisRates>,
) {
  const rates = ratesOn(period.end);
  const result = readInvestmentPeriod(indexes, period, unit,
    (amount, from) => convertCurrencyAmount(amount, from, unit, rates), "analysis");
  const converted = result.rows.filter(row => row.active && row.book.currency !== row.currency);
  const carriedRates = rates.flatMap(rate => {
    if (rate.day === period.end) return [];
    const quote = rate.baseCurrency === "USD" ? rate.quoteCurrency : rate.baseCurrency;
    return converted.some(row => row.book.currency === quote || row.currency === quote)
      ? [{ quote, day: rate.day }] : [];
  });
  return { ...result, carriedRates };
}

export type PerformancePeriod = ReturnType<typeof readPerformancePeriod>;
