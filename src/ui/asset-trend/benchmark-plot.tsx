import { ReferenceLine } from "recharts";

import { marketBenchmarkLabel } from "@/domain/market-benchmark";

import { CurveLine } from "./plot-parts";
import {
  benchmarkAssetLabel,
  percentage,
  trendDomain,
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
  const last = data.findLast((point) => point.assets !== null);
  return {
    dataKey: "assets" as const,
    data,
    ariaLabel: `${assetsLabel}与市场价格指数趋势`,
    name: `我的${assetsLabel}`,
    domain: trendDomain(Math.min(...values), Math.max(...values), 0.01),
    formatValue: (value: number) => percentage(value),
    tooltip: renderTrendTooltip(data, (point) => benchmarkTooltipRows(point, props, benchmark)),
    end: last && { day: last.day, value: last.assets!, events: last.events },
    referenceLine: <ReferenceLine stroke="var(--line-2)" strokeWidth={1} y={0} />,
    spxLine: enabledSymbols.includes(".SPX.US") ? (
      <CurveLine
        dataKey=".SPX.US"
        name={marketBenchmarkLabel(".SPX.US")}
        stroke="var(--benchmark-spx)"
      />
    ) : null,
    ndxLine: enabledSymbols.includes(".NDX.US") ? (
      <CurveLine
        dataKey=".NDX.US"
        name={marketBenchmarkLabel(".NDX.US")}
        stroke="var(--benchmark-ndx)"
        strokeDasharray="1 6"
        strokeWidth={2.8}
      />
    ) : null,
  };
}
