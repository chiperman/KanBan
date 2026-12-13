import {
  type MarketBenchmarkComparison,
  type MarketBenchmarkSymbol,
} from "@/domain/market-benchmark";

export type AssetTrendChartPoint = {
  amount: string | null;
  day: string;
  events?: AssetTrendEvent[];
  inferred?: boolean;
  manualRecordDay?: string;
  unavailableLabel?: string;
  observed: boolean;
  status: "complete" | "incomplete" | "expired";
  tooltipReference?: {
    amount: string;
    status: AssetTrendChartPoint["status"];
    day?: string;
  };
};

export type AssetTrendEvent = {
  amount: string;
  currency: string;
  kind: "opening" | "deposit" | "withdrawal";
  originalAmount?: { amount: string; currency: string };
};

export type ChartDatum = AssetTrendChartPoint & {
  historicalAmount: string | null;
  historicalLabel: string | null;
  historicalValue: number | null;
  value: number | null;
};

export type BenchmarkChartDatum = AssetTrendChartPoint & {
  ".NDX.US": number | null;
  ".SPX.US": number | null;
  assets: number | null;
};

export type AssetTrendBenchmark = {
  assetScopeLabel: string;
  comparison: MarketBenchmarkComparison | null;
  enabledSymbols: MarketBenchmarkSymbol[];
  returnComparison?: boolean;
};

export const TREND_CHART_ANIMATION_DURATION = 600;
// Recharts rounds measured axis widths; leave room for fractional glyph bounds.
export const TREND_CHART_AXIS_INSET = 4;
// The rolling readout can retain a digit and separator after the target axis narrows.
export const TREND_CHART_COUNTER_AXIS_INSET = TREND_CHART_AXIS_INSET + 16;
// Keep event shapes above the cursor and active dot.
export const FUNDING_EVENT_Z_INDEX = 1300;

export function missingRateLabel(day: string) {
  return `缺少 ${day} 的汇率`;
}

export function trendRateMessages(days: ReadonlySet<string>, points: readonly AssetTrendChartPoint[], currency: string) {
  if (!days.size) return {};
  const reason = days.size === 1 ? missingRateLabel([...days][0]) : `${days.size} 个记录日缺少汇率`;
  return points.some(point => point.amount !== null || point.tooltipReference)
    ? { notice: reason }
    : { emptyMessage: `${reason}，无法折算为 ${currency}` };
}

export function benchmarkAssetLabel({ assetScopeLabel, returnComparison }: AssetTrendBenchmark): string {
  if (returnComparison) return `${assetScopeLabel}收益率`;
  return assetScopeLabel.endsWith("资产") ? assetScopeLabel : `${assetScopeLabel}资产`;
}

const standardTick = new Intl.NumberFormat("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

export function trendScale(minimum: number, maximum: number, unit: "amount" | "percent" | "ratio") {
  const scale = unit === "ratio" ? 100 : 1;
  const padding = maximum === minimum
    ? Math.max(Math.abs(maximum) * 0.1, 1 / scale)
    : (maximum - minimum) * 0.08;
  const domain: [number, number] = [
    minimum >= 0 ? Math.max(0, minimum - padding) : minimum - padding,
    maximum + padding,
  ];
  // 刻度是图表库生成的浮点数。按可见跨度多留一位小数，避免相邻刻度舍入成相同读数。
  const span = (domain[1] - domain[0]) * scale;
  const digits = Math.min(18, Math.ceil(Math.log10(10 / span)));
  const formatter = digits > 2
    ? new Intl.NumberFormat("en-US", { minimumFractionDigits: 2, maximumFractionDigits: digits })
    : standardTick;
  function formatValue(value: number) {
    const tick = value === 0 ? 0 : value * scale;
    const text = digits <= 2 && tick !== 0 && Math.abs(tick) < 0.005
      ? tick < 0 ? "-<0.01" : "<0.01"
      : formatter.format(tick);
    return unit === "amount" ? text : `${text}%`;
  }
  return { domain, formatValue };
}

export function percentage(value: number, signed = false): string {
  const normalized = Math.abs(value) < 0.000_000_1 ? 0 : value;
  return `${signed && normalized > 0 ? "+" : ""}${(normalized * 100).toFixed(2)}%`;
}

export type AssetTrendChartProps = {
  animateCurrencyChange?: boolean;
  ariaLabel: string;
  benchmark?: AssetTrendBenchmark | null;
  chartHeight?: number;
  currency: string;
  currentDay: string;
  dateAxisPresentation?: "default" | "compact";
  formatAmount(value: string): string;
  formatDay(day: string): string;
  isSensitiveHidden?: boolean;
  historicalSeries?: {
    label: string;
    points: AssetTrendChartPoint[];
  } | null;
  emptyMessage?: string;
  points: AssetTrendChartPoint[];
  showCurrency?: boolean;
  showDotFill?: boolean;
  showLineGlow?: boolean;
  lineType?: "linear" | "monotone" | "stepAfter";
  plotPresentation?: "default" | "minimal";
  variant?: "source" | "total";
};
