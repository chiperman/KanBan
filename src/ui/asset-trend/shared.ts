import { type ReactNode } from "react";

import type { AssetSourceSummary } from "@/domain/asset-sources";
import { shanghaiDay } from "@/domain/daily-asset-snapshots";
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

export function usesRetainedTrendData(
  source: Pick<AssetSourceSummary, "kind" | "lifecycle" | "sync">,
  day: string,
): boolean {
  return source.kind !== "manual" && (
    source.lifecycle === "disconnected" ||
    source.sync.status === "expired" ||
    shanghaiDay(source.sync.lastSuccessfulAt) < day
  );
}

export function assetLabel(assetScopeLabel: string): string {
  return assetScopeLabel.endsWith("资产") ? assetScopeLabel : `${assetScopeLabel}资产`;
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

export type ResolvedChartProps = Required<Omit<AssetTrendChartProps, "benchmark" | "chartHeight" | "showLineGlow">> &
  Pick<AssetTrendChartProps, "chartHeight">;
export type PlotFrameProps = {
  dateAxis: ReactNode;
  benchmarkLegend: ReactNode;
  dotFillId: string;
  glowId?: string;
};
