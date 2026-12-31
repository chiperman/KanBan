import { decimalCompare, decimalMultiply } from "./decimal";
import type { InvestmentPeriod } from "./investment-periods";

type TrendPeriod = Pick<InvestmentPeriod, "period" | "total" | "returnRatio">;

export function investmentReturnTrend(series: readonly TrendPeriod[]) {
  const amounts = series.map(row => row.returnRatio === null ? null : decimalMultiply(row.returnRatio, "100"));
  const first = series[0];
  if (first && first.period.start === first.period.end && !first.period.includeStart &&
      first.total !== null && decimalCompare(first.total, "0") > 0 && amounts.some(amount => amount !== null)) {
    amounts[0] = "0";
  }
  return amounts;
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

function dayAtMonthOffset(day: string, offset: number): string {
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
