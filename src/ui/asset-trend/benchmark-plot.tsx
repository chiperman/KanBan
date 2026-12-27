import type { TrendLine } from "./plot-parts";
import {
  benchmarkAssetLabel,
  trendScale,
  type AssetTrendChartProps,
  type BenchmarkChartDatum,
} from "./shared";
import { benchmarkTooltipRows, renderTrendTooltip } from "./tooltip";

export function benchmarkPlot(props: AssetTrendChartProps) {
  const { benchmark } = props;
  if (benchmark?.comparison?.reason !== null || benchmark.enabledSymbols.length === 0) return null;

  const { comparison, enabledSymbols } = benchmark;
  const comparisonByDay = new Map(comparison.points.map((point) => [point.day, point]));
  const data: BenchmarkChartDatum[] = props.points.map((point) => {
    const match = comparisonByDay.get(point.day);
    return {
      ...point,
      ".NDX.US": match?.[".NDX.US"] == null ? null : Number(match[".NDX.US"]),
      ".SPX.US": match?.[".SPX.US"] == null ? null : Number(match[".SPX.US"]),
      assets: match?.assets == null ? null : Number(match.assets),
    };
  });
  const values = data.flatMap((point) => [
    ...(point.assets === null ? [] : [point.assets]),
    ...enabledSymbols.flatMap((symbol) => point[symbol] === null ? [] : [point[symbol]]),
  ]);
  const assetsLabel = benchmarkAssetLabel(benchmark);
  const lines: TrendLine[] = [];
  const type = props.lineType === "linear" ? "linear" : "monotone";
  if (enabledSymbols.includes(".SPX.US") && !comparison.carriedFrom?.[".SPX.US"]) {
    lines.push({ type, stroke: "var(--benchmark-spx)", values: data.map(point => point[".SPX.US"]) });
  }
  if (enabledSymbols.includes(".NDX.US") && !comparison.carriedFrom?.[".NDX.US"]) {
    lines.push({ type, stroke: "var(--benchmark-ndx)", strokeDasharray: "1 6", strokeWidth: 2.8,
      values: data.map(point => point[".NDX.US"]) });
  }
  return {
    dataKey: "assets" as const,
    data,
    ariaLabel: `${assetsLabel}与市场价格指数趋势`,
    ...trendScale(Math.min(...values), Math.max(...values), "ratio"),
    tooltip: renderTrendTooltip(data, point => benchmarkTooltipRows(point, props, benchmark)),
    values: data.map(point => point.assets),
    lines,
  };
}
