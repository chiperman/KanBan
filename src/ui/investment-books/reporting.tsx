import { createContext, useContext } from "react";
import type { AssetExchangeRate } from "@/domain/assets";
import { createAnalysisRates } from "@/domain/investment-analysis";
import { convertCurrencyAmount, latestReportingRates, type ReportingCurrency } from "@/domain/valuation";
import type { AssetTrendChartPoint } from "@/ui/asset-trend/shared";
import { AssetFinancialValue } from "@/ui/asset-financial-value";
import { bookMoney } from "./shared";

export type BookRates = Record<string, AssetExchangeRate[]>;

// 只折算已计算的读数，账本、收益率和对账证据始终保留原币。
export function bookReporting(currency: ReportingCurrency, history: BookRates, today: string, live: AssetExchangeRate[]) {
  const current = latestReportingRates([...live, ...(history[today] ?? [])]);
  function convert(amount: string, native: string, day: string) {
    return convertCurrencyAmount(amount, native, currency, day === today ? current : history[day] ?? []);
  }
  function money<Unit extends string>(amount: string, native: Unit, day: string) {
    const converted = convert(amount, native, day);
    return converted === null ? { amount, currency: native } : { amount: converted, currency };
  }

  function series<T extends AssetTrendChartPoint>(points: T[], native: string, rate: boolean) {
    let missing = false;
    let first = -1;
    const converted = points.map((point, index) => {
      const events = point.events?.map(event => {
        if (event.currency === currency || event.originalAmount?.currency === currency) return event;
        const value = convert(event.amount, event.currency, point.day);
        if (value === null) return event;
        return { ...event, amount: value, currency,
          originalAmount: event.originalAmount ?? { amount: event.amount, currency: event.currency } };
      });
      if (rate || point.amount === null) return { ...point, events };
      const amount = convert(point.amount, native, point.manualRecordDay ?? point.day)
        ?? (point.manualRecordDay ? convert(point.amount, native, point.day) : null);
      if (amount === null) {
        missing = true;
        return { ...point, events, amount: null, unavailableLabel: "缺少当日汇率", status: "incomplete" as const };
      }
      if (first === -1) first = index;
      return { ...point, events, amount };
    });
    if (missing && first === -1) return { points, currency: native, note: `缺少区间汇率，走势以 ${native} 显示` };
    // 仅裁掉无折算依据的开头，保留用户选择的分析区间及区间内的缺失日。
    const trim = missing && first > 0 && converted.slice(0, first).some(row => row.unavailableLabel);
    return {
      points: trim ? converted.slice(first) : converted,
      currency: rate ? "%" : currency,
      note: trim ? `${currency} 走势始于 ${converted[first].day}，此前缺少汇率`
        : missing ? "缺少当日汇率的日期不显示折算金额" : null,
    };
  }
  return { currency, convert, money, series, analysisRates: createAnalysisRates(history, today, live) };
}

export const BookReporting = createContext<ReturnType<typeof bookReporting> | null>(null);

export function useBookReporting() {
  const value = useContext(BookReporting);
  if (!value) throw new Error("缺少投资账本计价信息");
  return value;
}

export function BookAmount({ amount, native, day, masked }: {
  amount: string | null; native: string; day: string; masked?: boolean;
}) {
  const reporting = useBookReporting();
  if (amount === null) return <>—</>;
  const shown = reporting.money(amount, native, day);
  return <AssetFinancialValue unit={shown.currency}>{masked ? "••••••" : bookMoney(shown.amount)}</AssetFinancialValue>;
}
