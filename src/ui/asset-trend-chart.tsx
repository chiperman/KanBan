"use client";

import { useId } from "react";
import { Area, CartesianGrid, ComposedChart, ReferenceDot, ResponsiveContainer, XAxis } from "recharts";

import { marketBenchmarkLabel } from "@/domain/market-benchmark";

import { benchmarkPlot } from "./asset-trend/benchmark-plot";
import { AssetTrendDateTick, CalendarAssetTrendXAxis } from "./asset-trend/date-axis";
import { FundingEventLegend, FundingEventOverlay } from "./asset-trend/funding-events";
import { CurveLine, matchTrendPointsByDay, TrendEffects } from "./asset-trend/plot-parts";
import {
  benchmarkAssetLabel,
  TREND_CHART_ANIMATION_DURATION,
  TREND_CHART_AXIS_INSET,
  TREND_CHART_COUNTER_AXIS_INSET,
  type AssetTrendChartProps,
  type BenchmarkChartDatum,
  type ChartDatum,
} from "./asset-trend/shared";
import { TrendChartSurface } from "./asset-trend/tooltip";
import { TrendValueAxis } from "./asset-trend/value-axis";
import { valuePlot } from "./asset-trend/value-plot";

export {
  AssetTrendDateTick,
  calendarAssetTrendTicks,
  CalendarAssetTrendXAxis,
  CompactAssetTrendDateTick,
} from "./asset-trend/date-axis";
export type { AssetTrendChartPoint, AssetTrendEvent } from "./asset-trend/shared";

export function AssetTrendChart(props: AssetTrendChartProps) {
  const {
    benchmark,
    chartHeight,
    currency,
    dateAxisPresentation,
    formatDay,
    isSensitiveHidden = false,
    lineType = "monotone",
    points,
    showDotFill = true,
    showLineGlow = true,
    variant = "total",
  } = props;
  const dotFillId = `asset-trend-dots-${useId().replace(/[^a-zA-Z0-9]/g, "")}`;
  const glowId = showLineGlow ? `${dotFillId}-glow` : undefined;
  const className = `asset-trend-comparison asset-trend-comparison--${variant}`;
  const plot = benchmarkPlot(props) ?? valuePlot(props);
  if ("empty" in plot) return <div className={className}>{plot.empty}</div>;

  const { data, dataKey, domain, end } = plot;
  const benchmarkVisible = plot.dataKey === "assets";
  const minimalPlot = !benchmarkVisible && plot.minimal;
  const animateCurrencyChange = !benchmarkVisible && (props.animateCurrencyChange ?? false);
  const animatedCurrency = animateCurrencyChange && !minimalPlot ? currency : undefined;
  const axisInset = animatedCurrency ? TREND_CHART_COUNTER_AXIS_INSET : TREND_CHART_AXIS_INSET;
  const showEndMarker = end !== undefined && (minimalPlot || !end.events?.length);
  const markerFollowsCurve = animateCurrencyChange && showEndMarker && data.length > 1;

  const firstYear = points[0]?.day.slice(0, 4) ?? "";
  const lastYear = points.at(-1)?.day.slice(0, 4) ?? "";
  const formatAxisDay = firstYear !== lastYear ? (day: string) => day : formatDay;
  const dateAxis = minimalPlot ? (
    <XAxis dataKey="day" hide />
  ) : dateAxisPresentation === "compact" ? (
    <CalendarAssetTrendXAxis points={points} />
  ) : (
    <XAxis
      axisLine={{ stroke: "var(--line-2)" }}
      dataKey="day"
      interval="preserveStartEnd"
      minTickGap={40}
      tick={AssetTrendDateTick}
      tickFormatter={formatAxisDay}
      tickLine={{ stroke: "var(--line-2)" }}
    />
  );
  const benchmarkLegend = benchmark ? (
    <div
      aria-hidden={!benchmarkVisible && !benchmark.returnComparison}
      aria-label="已显示曲线"
      className="investment-performance__benchmark-series"
    >
      <span className="investment-performance__benchmark-series--assets">
        我的{benchmarkAssetLabel(benchmark)}
      </span>
      {benchmarkVisible && benchmark.enabledSymbols.includes(".SPX.US") ? (
        <span className="investment-performance__benchmark-series--spx">
          {marketBenchmarkLabel(".SPX.US")}
        </span>
      ) : null}
      {benchmarkVisible && benchmark.enabledSymbols.includes(".NDX.US") ? (
        <span className="investment-performance__benchmark-series--ndx">
          {marketBenchmarkLabel(".NDX.US")}
        </span>
      ) : null}
    </div>
  ) : null;

  const area = showDotFill ? (
    <Area
      activeDot={false}
      baseValue={domain[0]}
      connectNulls
      dataKey={dataKey}
      dot={false}
      fill={`url(#${dotFillId})`}
      fillOpacity={1}
      animationDuration={TREND_CHART_ANIMATION_DURATION}
      animationEasing="ease-out"
      animationMatchBy={animateCurrencyChange ? matchTrendPointsByDay : undefined}
      isAnimationActive="auto"
      stroke="none"
      type={lineType}
    />
  ) : null;
  const line = (
    <CurveLine
      activeDot
      dataKey={dataKey}
      filter={glowId ? `url(#${glowId})` : undefined}
      matchByDay={animateCurrencyChange}
      name={benchmarkVisible ? plot.name : undefined}
      showEndMarker={markerFollowsCurve}
      stroke="var(--display)"
      strokeWidth={minimalPlot ? 3 : 2.4}
      type={lineType}
    />
  );

  // Keep the Recharts tree mounted and preserve each mode's series order.
  return (
    <div className={className}>
      {benchmarkLegend}
      <TrendChartSurface>
        <ResponsiveContainer
          width="100%"
          height={chartHeight ?? (variant === "source" ? 168 : 300)}
        >
          <ComposedChart<ChartDatum | BenchmarkChartDatum>
            accessibilityLayer
            aria-label={plot.ariaLabel}
            data={data}
            margin={{
              top: minimalPlot ? 32 : 12,
              right: minimalPlot ? 8 : variant === "source" ? 12 : 20,
              bottom: minimalPlot ? 32 : 6,
              left: minimalPlot ? 0 : axisInset,
            }}
            role="img"
          >
            <TrendEffects dotsId={dotFillId} glowId={glowId} />
            {minimalPlot || animateCurrencyChange ? null : (
              <CartesianGrid horizontal vertical={false} stroke="var(--line)" strokeDasharray="0" />
            )}
            {dateAxis}
            <TrendValueAxis
              animatedCurrency={animatedCurrency}
              domain={domain}
              formatValue={plot.formatValue}
              hide={minimalPlot}
              isSensitiveHidden={isSensitiveHidden}
            />
            {plot.tooltip}
            {plot.referenceLine}
            {benchmarkVisible ? (
              <>
                {area}
                {line}
                {plot.spxLine}
                {plot.ndxLine}
              </>
            ) : (
              <>
                {plot.historicalLine}
                {area}
                {line}
                {plot.extentLabels}
              </>
            )}
            {showEndMarker && !markerFollowsCurve ? (
              <ReferenceDot
                fill="var(--surface)"
                r={5}
                stroke="var(--display)"
                strokeWidth={2.4}
                x={end.day}
                y={end.value}
              />
            ) : null}
            {!minimalPlot && data.some((point) => point.events?.length) ? (
              <FundingEventOverlay points={data} dataKey={dataKey} type={lineType} />
            ) : null}
          </ComposedChart>
        </ResponsiveContainer>
      </TrendChartSurface>
      {!minimalPlot ? <FundingEventLegend points={data} /> : null}
    </div>
  );
}
