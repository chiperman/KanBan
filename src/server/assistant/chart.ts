import {
  decimalCompare,
  decimalDivide,
  decimalMultiply,
  decimalSubtract,
  decimalToFixed,
} from "@/domain/decimal";
import type { AssistantChart, ChartMetric } from "@/domain/assistant-chart";
import { readPerformancePeriod, type createAnalysisRates } from "@/domain/investment-analysis";
import { investmentTrendValues } from "@/domain/investment-performance-trend";
import { calendarPeriod, offsetDay, type InvestmentIndex } from "@/domain/investment-periods";
import {
  projectTotalAssetTrendObservations,
  totalAssetTrendStatus,
  type ScopedObservations,
} from "@/domain/total-asset-trend";
import type { ReportingCurrency } from "@/domain/valuation";
import type { AppServices } from "../app-services";
import { bounds, includesBook, type PeriodQuery } from "./query";

export function analysisPeriod(period: PeriodQuery["period"], startDay: string, endDay: string) {
  return period === "today" || period === "month-to-date" || period === "year-to-date" || period === "custom"
    ? calendarPeriod(startDay, endDay)
    : { start: startDay, end: endDay, includeStart: period === "all" };
}

// 限制长区间的图表体积。所有点都来自同一时间轴，首尾日期始终参与计算。
function timeline(start: string, end: string) {
  const span = (Date.parse(end) - Date.parse(start)) / 86400000;
  const steps = Math.min(span, 92);
  return Array.from({ length: steps + 1 }, (_, i) => offsetDay(start, Math.round((i * span) / (steps || 1))));
}

export function chartReader(input: {
  store: AppServices["dailyAssetSnapshots"];
  scoped: ScopedObservations;
  indexes: InvestmentIndex[];
  rates: ReturnType<typeof createAnalysisRates>;
  today: string;
  currency: ReportingCurrency;
}) {
  const { store, scoped, indexes, rates, today, currency } = input;
  return async (query: PeriodQuery, metric: ChartMetric, compare: boolean): Promise<AssistantChart | { issue: string }> => {
    const selected = indexes.filter((item) => includesBook(query.book, item.ledger.book.id));
    const total = metric === "assets" && (!query.book || query.book === "all") && !compare;
    const first = (
      total ? scoped.map((item) => item.observation.day) : selected.flatMap((row) => row.ledger.firstTrendDay ?? [])
    ).sort()[0];
    const range = bounds(query, today, first);
    if (!range) return { issue: "请提供有记录的有效日期区间。" };
    const { startDay, endDay } = range;
    if (total) {
      const points = projectTotalAssetTrendObservations(scoped, await store.listImportedSourceHistoryObservations())
        .filter((p) => p.day >= startDay && p.day <= endDay)
        .sort((a, b) => a.day.localeCompare(b.day) || a.capturedAt.localeCompare(b.capturedAt));
      const known = new Map(
        points.map((p) => [p.day, totalAssetTrendStatus(p, currency) === "complete" ? p.total[currency] : null]),
      );
      const dates = Array.from(known.keys());
      const days =
        dates.length <= 93 ? dates : Array.from({ length: 93 }, (_, i) => dates[Math.round((i * (dates.length - 1)) / 92)]);
      const values = days.map((day) => {
        const value = known.get(day);
        return value == null ? null : decimalToFixed(value, 2);
      });
      if (!values.some((value) => value !== null))
        return { issue: "这段时间没有可核对的完整总资产观测。请到总览检查来源覆盖与汇率。" };
      return {
        ...range,
        metric,
        currency,
        days,
        lines: [{ label: "总资产", values }],
        carried: 0,
        basis: "只显示总览已记录的日期，缺日仅连线，来源或汇率不全时留空。总资产变化包含出入金，不代表投资盈亏。",
      };
    }
    const days = timeline(startDay, endDay);
    const groups = compare || Array.isArray(query.book) ? selected.map((index) => [index]) : [selected];
    if (!selected.length) return { issue: "请先在收益页启用投资账本。" };
    const carried = new Set<string>();
    // 指定单个账本时沿用收益页的原币明细，多账本同图时统一折算。
    const unit = selected.length === 1 && query.book && query.book !== "all" ? selected[0].ledger.book.currency : currency;
    const lines = groups.map((group) => {
      const label = group.length === 1 ? group[0].ledger.book.name : "账本合计";
      const series = days.map((day) => {
        const row = readPerformancePeriod(group, analysisPeriod(query.period, startDay, day), unit, rates);
        if (row.carriedRates.length || row.rows.some((item) => item.openingCarriedFrom || item.closingCarriedFrom))
          carried.add(day);
        return row;
      });
      const values =
        metric === "assets"
          ? series.map((row) => (row.currency === unit ? row.total : null))
          : investmentTrendValues(series, metric, unit);
      const amounts = Array.isArray(values)
        ? values
        : values.currency === unit || metric === "return"
          ? values.amounts
          : days.map(() => null);
      return { label, values: amounts.map((value) => (value === null ? null : decimalToFixed(value, 2))) };
    });
    if (lines.every((line) => line.values.every((value) => value === null)))
      return { issue: "没有可比的账本数据。请核对期初本金、估值日期和汇率，或换个区间。" };
    const basis =
      metric === "assets"
        ? "按所选账本资产金额比较，含出入金。"
        : "从同一区间起点累计，扣除净流入。收益率按 Modified Dietz 计算，未年化。区间内新建账本按实际开始日计算。";
    return {
      ...range,
      metric,
      currency: metric === "return" ? "%" : unit,
      days,
      lines,
      carried: carried.size,
      basis:
        basis +
        "缺少依据的点留空。" +
        (carried.size ? carried.size + " 个日期沿用此前完整估值或汇率，估值加计后续净流入。" : ""),
    };
  };
}

type ObservedPoint = { day: string; value: string };
type ChartAnalysis = {
  label: string;
  observedPoints: number;
  first?: ObservedPoint;
  last?: ObservedPoint;
  change?: string;
  changePercent?: string;
  highest?: ObservedPoint;
  lowest?: ObservedPoint;
  largestObservedChange?: {
    from: string;
    to: string;
    elapsedDays: number;
    change: string;
    changePercent: string | null;
    meaning: string;
  };
};

function percentChange(after: string, before: string) {
  if (decimalCompare(before, "0") === 0) return null;
  return decimalToFixed(decimalMultiply(decimalDivide(decimalSubtract(after, before), before), "100"), 2) + "%";
}

// 从同一组完整观测计算可复核的首尾、高低和最大相邻变化，不把缺日或图形轮廓当事实。
export function chartAnalysis(chart: AssistantChart): ChartAnalysis[] {
  const { days, lines } = chart;
  return lines.map((line) => {
    const points = line.values.flatMap((value, index) =>
      value === null ? [] : [{ day: days[index]!, value }]
    );
    if (!points.length) return { label: line.label, observedPoints: 0 };
    const first = points[0]!;
    const last = points.at(-1)!;
    const highest = points.reduce((best, point) =>
      decimalCompare(point.value, best.value) > 0 ? point : best
    );
    const lowest = points.reduce((best, point) =>
      decimalCompare(point.value, best.value) < 0 ? point : best
    );
    let largest: ChartAnalysis["largestObservedChange"];
    for (let index = 1; index < points.length; index++) {
      const before = points[index - 1]!;
      const after = points[index]!;
      const change = decimalSubtract(after.value, before.value);
      if (!largest || decimalCompare(change.replace(/^-/, ""), largest.change.replace(/^-/, "")) > 0) {
        largest = {
          from: before.day,
          to: after.day,
          elapsedDays: Math.round((Date.parse(after.day) - Date.parse(before.day)) / 86400000),
          change,
          changePercent: percentChange(after.value, before.value),
          meaning: "两个完整观测日期之间的变化。缺失日期没有观测，不能称为单日变化。",
        };
      }
    }
    return {
      label: line.label,
      observedPoints: points.length,
      first,
      last,
      change: decimalSubtract(last.value, first.value),
      changePercent: percentChange(last.value, first.value) ?? undefined,
      highest,
      lowest,
      largestObservedChange: largest,
    };
  });
}

export function chartParagraphs(chart: AssistantChart) {
  const analysis = chartAnalysis(chart);
  const unit = chart.currency === "%" ? "%" : " " + chart.currency;
  const paragraphs = analysis.flatMap((line) => {
    if (!line.first || !line.last) return [];
    const opening =
      "最近 30 天共有 " +
      line.observedPoints +
      " 个完整观测。" +
      line.first.day +
      " 为 " +
      line.first.value +
      unit +
      "，" +
      line.last.day +
      " 为 " +
      line.last.value +
      unit +
      "，变化 " +
      line.change +
      unit +
      (line.changePercent ? "（" + line.changePercent + "）" : "") +
      "。";
    const largest = line.largestObservedChange;
    const detail = largest
      ? "相邻完整观测之间的最大变化出现在 " +
        largest.from +
        " 至 " +
        largest.to +
        "，相隔 " +
        largest.elapsedDays +
        " 天，变化 " +
        largest.change +
        unit +
        (largest.changePercent ? "（" + largest.changePercent + "）" : "") +
        "。" +
        largest.meaning
      : "";
    return [[opening, detail].filter(Boolean).join("")];
  });
  return paragraphs.length ? [...paragraphs, "口径：" + chart.basis] : [];
}

// 直接引用图表读数，不根据缺失或沿用的估值推断中间走势。
export function chartSummary(chart: AssistantChart) {
  const { metric, currency, carried, endDay } = chart;
  const unit = currency === "%" ? "%" : " " + currency;
  const metricName = metric === "return" ? "累计收益率" : metric === "profit" ? "累计盈亏" : "资产";
  const readings = chartAnalysis(chart).flatMap((line) => {
    if (!line.last) return [];
    const at = line.last.day === endDay ? "" : "（截至 " + line.last.day + "）";
    return [(line.label === "总资产" ? "总资产" : line.label + metricName) + at + " " + line.last.value + unit];
  });
  const caveat = carried
    ? "图中有 " + carried + " 个日期沿用此前的估值或汇率，结果含估算。"
    : metric === "assets"
      ? "资产金额包含资金进出，不能直接当作收益。"
      : "";
  return readings.join("，") + "。" + caveat;
}
