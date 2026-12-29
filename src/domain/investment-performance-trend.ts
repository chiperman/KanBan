import { decimalCompare, decimalMultiply } from "./decimal";
import type { InvestmentPeriod } from "./investment-periods";
import type { ReportingCurrency } from "./valuation";

type TrendPeriod = Pick<InvestmentPeriod, "period" | "total" | "currency" | "profit" | "returnRatio">;

export function investmentTrendValues(
  series: readonly TrendPeriod[], metric: "return" | "profit", reporting: ReportingCurrency,
) {
  const rate = metric === "return";
  // 「全部账本」也可能只有一本已开始。仅在所有可用收益同币种时使用原币。
  let currency: ReportingCurrency | "%" = rate ? "%" : reporting;
  if (!rate) {
    const unit = series.find(row => row.profit !== null)?.currency;
    if (unit && unit !== reporting && series.every(row => row.profit === null || row.currency === unit)) currency = unit;
  }
  const amounts = series.map(row => {
    if (rate) return row.returnRatio === null ? null : decimalMultiply(row.returnRatio, "100");
    return row.currency === currency ? row.profit : null;
  });

  const first = series[0];
  if (first && first.period.start === first.period.end && !first.period.includeStart && first.total !== null &&
      (rate ? decimalCompare(first.total, "0") > 0 : first.currency === currency) &&
      amounts.some(amount => amount !== null)) {
    amounts[0] = "0";
  }
  return { currency, amounts };
}

export type InvestmentPerformanceIntervalPreset =
  | "7d"
  | "month-to-date"
  | "1m"
  | "6m"
  | "year-to-date"
  | "1y"
  | "all"
  | "custom";

export type InvestmentPerformanceCustomRange = {
  endDay: string;
  startDay: string;
};

const DAY_MS = 86_400_000;

export function dayAtMonthOffset(day: string, offset: number): string {
  const [year, month, date] = day.split("-").map(Number);
  const targetMonth = new Date(Date.UTC(year, month - 1 + offset, 1));
  const targetYear = targetMonth.getUTCFullYear();
  const targetMonthIndex = targetMonth.getUTCMonth();
  const lastDate = new Date(
    Date.UTC(targetYear, targetMonthIndex + 1, 0),
  ).getUTCDate();
  return new Date(
    Date.UTC(targetYear, targetMonthIndex, Math.min(date, lastDate)),
  ).toISOString().slice(0, 10);
}

export function calendarTrendRange(
  preset: "month-to-date" | "year-to-date" | "previous-month" | "previous-year",
  currentDay: string,
): InvestmentPerformanceCustomRange {
  const startOfPeriod = (day: string) => preset === "month-to-date" || preset === "previous-month"
    ? `${day.slice(0, 7)}-01` : `${day.slice(0, 4)}-01-01`;
  const endDay = preset === "previous-month" || preset === "previous-year"
    ? new Date(Date.parse(startOfPeriod(currentDay)) - DAY_MS).toISOString().slice(0, 10)
    : currentDay;
  return { startDay: startOfPeriod(endDay), endDay };
}

export function trendRangeBounds(
  preset: InvestmentPerformanceIntervalPreset,
  currentDay: string,
  firstTrendDay?: string,
  customRange?: InvestmentPerformanceCustomRange | null,
): InvestmentPerformanceCustomRange | null {
  if (preset === "custom") {
    return customRange && customRange.startDay <= customRange.endDay && customRange.endDay <= currentDay
      ? customRange : null;
  }
  if (preset === "all") {
    return firstTrendDay && firstTrendDay <= currentDay ? { startDay: firstTrendDay, endDay: currentDay } : null;
  }
  if (preset === "month-to-date" || preset === "year-to-date") {
    return calendarTrendRange(preset, currentDay);
  }
  const startDay = preset === "7d"
    ? new Date(Date.parse(currentDay) - 6 * DAY_MS).toISOString().slice(0, 10)
    : dayAtMonthOffset(currentDay, preset === "1m" ? -1 : preset === "6m" ? -6 : -12);
  return { startDay, endDay: currentDay };
}

export function rangeDays(
  preset: InvestmentPerformanceIntervalPreset,
  currentDay: string,
  firstTrendDay: string | undefined,
  customRange?: InvestmentPerformanceCustomRange | null,
): string[] {
  const range = trendRangeBounds(preset, currentDay, firstTrendDay, customRange);
  if (!range) return [];
  const end = Date.parse(range.endDay);
  const days: string[] = [];
  for (let time = Date.parse(range.startDay); time <= end; time += DAY_MS) {
    days.push(new Date(time).toISOString().slice(0, 10));
  }
  return days;
}
