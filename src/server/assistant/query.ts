import { datePattern } from "@/shared/assistant-input";
import { z } from "zod";
import { offsetDay } from "@/domain/investment-periods";
import {
  dayAtMonthOffset,
  trendRangeBounds,
  type InvestmentPerformanceIntervalPreset,
} from "@/domain/investment-performance-trend";
import { isCalendarDay } from "@/shared/guards";
import { investmentBook, type InvestmentBookId } from "@/domain/investment-books";
import { sourceInvestmentBookId, type SourceBookIdentity } from "@/domain/source-investment-book";

export function bookNames(text: string) {
  const ids: InvestmentBookId[] = [];
  if (/美股|美国股票|美国证券|us[- ]?stocks/i.test(text)) ids.push("us-stocks");
  if (/(?<![a-z])a\s*股|沪深|沪股|深股|a-shares/i.test(text)) ids.push("a-shares");
  if (/虚拟货币|加密|币圈|数字货币|crypto/i.test(text)) ids.push("crypto");
  return ids;
}

export function scopeSources<T extends SourceBookIdentity & { id: string }>(sources: T[], books: InvestmentBookId[], accounts: string[] = []) {
  if (!books.length && !accounts.length) return { sources, label: "" };
  const label = accounts.length ? (accounts.length === 1 ? "所选账户" : "所选 " + accounts.length + " 个账户")
    : books.map((id) => investmentBook(id).name).join("、");
  return {
    sources: sources.filter((source) => {
      if (accounts.length && !accounts.includes(source.id)) return false;
      if (!books.length) return true;
      const id = sourceInvestmentBookId(source);
      return id !== null && books.includes(id);
    }),
    label,
  };
}

export const queryFields = {
  period: z.enum(["today", "7d", "30d", "1m", "6m", "1y", "month-to-date", "year-to-date", "all", "custom"]).optional(),
  book: z.enum(["all", "us-stocks", "a-shares", "crypto"]).optional(),
  start: z.string().max(10).nullish(),
  end: z.string().max(10).nullish(),
};
export type PeriodQuery = {
  period: InvestmentPerformanceIntervalPreset | "today" | "30d";
  book?: "all" | InvestmentBookId | InvestmentBookId[];
  start?: string | null;
  end?: string | null;
};

export function includesBook(scope: PeriodQuery["book"], id: InvestmentBookId) {
  return !scope || scope === "all" || (Array.isArray(scope) ? scope.includes(id) : scope === id);
}

export function bounds(query: PeriodQuery, today: string, first?: string) {
  const { period, start, end } = query;
  if (period === "today") return { startDay: today, endDay: today };
  if (period === "30d") return { startDay: offsetDay(today, -30), endDay: today };
  return trendRangeBounds(
    period,
    today,
    first,
    isCalendarDay(start) && isCalendarDay(end) && start >= "1900-01-01" ? { startDay: start, endDay: end } : null,
  );
}

export function datesIn(text: string, today: string) {
  return [...text.matchAll(datePattern)].map(([word, y, relative, m, d]) => {
    if (!m) return offsetDay(today, word === "前天" ? -2 : word.startsWith("昨") ? -1 : 0);
    const year = y || Number(today.slice(0, 4)) - (relative === "去年" ? 1 : 0);
    return year + "-" + m.padStart(2, "0") + "-" + d.padStart(2, "0");
  });
}

// 只有明确的单日才能用于记账。模糊区间、将来或无效日期留给用户核对。
export function recordDay(text: string, today: string, fallback: string, hint?: string | null) {
  const dates = datesIn(text, today);
  if (!dates.length)
    return (hint && text.includes(hint)) || /[年月日号]|明天|后天|天前|前晚|星期|上周|本周|周[一二三四五六天]/.test(text)
      ? ""
      : fallback;
  if (dates.length !== 1 || /明天|后天|天前|上周|星期/.test(text)) return "";
  return isCalendarDay(dates[0]) && dates[0] <= today ? dates[0] : "";
}

export function statedPeriod(text: string, today: string): Partial<PeriodQuery> {
  const days = datesIn(text, today);
  if (days.length) return { period: "custom", start: days[0], end: days.at(-1) };
  if (/本周|这周|本星期|这个星期/.test(text))
    return { period: "custom", start: offsetDay(today, -((new Date(today).getUTCDay() + 6) % 7)), end: today };
  if (/本季度?|这(?:个)?季度|上(?:个)?季度?/.test(text)) {
    const current = dayAtMonthOffset(today.slice(0, 7) + "-01", -((Number(today.slice(5, 7)) - 1) % 3));
    return /上(?:个)?季/.test(text)
      ? { period: "custom", start: dayAtMonthOffset(current, -3), end: offsetDay(current, -1) }
      : { period: "custom", start: current, end: today };
  }
  if (/上个?月/.test(text)) {
    const end = offsetDay(today.slice(0, 7) + "-01", -1);
    return { period: "custom", start: end.slice(0, 7) + "-01", end };
  }
  if (/上周|上星期/.test(text)) {
    const end = offsetDay(today, -((new Date(today).getUTCDay() + 6) % 7) - 1);
    return { period: "custom", start: offsetDay(end, -6), end };
  }
  if (/(?:近|过去)\s*(一个月|一月|1个月|1月)/.test(text)) return { period: "1m" };
  if (/(?:近|过去)\s*(?:三|3)个月/.test(text))
    return { period: "custom", start: offsetDay(dayAtMonthOffset(today, -3), 1), end: today };
  const month = text.match(/(?:(\d{4})年)?(\d{1,2})月份?(?!\d)/);
  if (month) {
    const start =
      (month[1] || Number(today.slice(0, 4)) - (/去年/.test(text) ? 1 : 0)) + "-" + month[2].padStart(2, "0") + "-01";
    if (!isCalendarDay(start) || start > today) return { period: "custom", start, end: today };
    const end = offsetDay(offsetDay(start, 32).slice(0, 7) + "-01", -1);
    return { period: "custom", start, end: end < today ? end : today };
  }
  const year = /去年/.test(text) ? +today.slice(0, 4) - 1 : Number(text.match(/(\d{4})年/)?.[1]);
  if (year && year > 1900)
    return { period: "custom", start: year + "-01-01", end: year + "-12-31" > today ? today : year + "-12-31" };
  if (/(?:近|过去)\s*30\s*(天|日)|30d|近三十天/.test(text)) return { period: "30d" };
  if (/(?:近|过去)\s*(七|7)\s*(天|日)|近一周|过去一周/.test(text)) return { period: "7d" };
  if (/本月|这个月|月初/.test(text)) return { period: "month-to-date" };
  if (/今年|本年|年初/.test(text)) return { period: "year-to-date" };
  if (/半年|6\s*个月/.test(text)) return { period: "6m" };
  if (/(?:近|过去)\s*[一1]?年/.test(text)) return { period: "1y" };
  if (/全部|所有|历来|以来|历次/.test(text)) return { period: "all" };
  return {};
}

export function periodFor(
  text: string,
  today: string,
  hint: Partial<PeriodQuery>,
  defaultPeriod: PeriodQuery["period"] = "1m",
): PeriodQuery {
  const books = bookNames(text);
  const range = statedPeriod(text, today);
  return {
    period: hint.period ?? defaultPeriod,
    start: hint.start,
    end: hint.end,
    ...range,
    book:
      books.length === 1
        ? books[0]
        : books.length > 1
          ? books
          : /所有账本|各账本|各个账本|全部账本|对比账本/.test(text)
            ? "all"
            : (hint.book ?? "all"),
  };
}
