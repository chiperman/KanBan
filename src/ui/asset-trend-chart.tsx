"use client";

import { useId, useMemo } from "react";
import { Surface } from "recharts";
import { marketBenchmarkLabel } from "@/domain/market-benchmark";
import { benchmarkPlot } from "./asset-trend/benchmark-plot";
import { TrendDateAxis } from "./asset-trend/date-axis";
import { FundingEventLegend } from "./asset-trend/funding-events";
import { InitialTrend } from "./asset-trend/initial-trend";
import { useTrendInteraction } from "./asset-trend/interaction";
import { useTrendLayout, type TrendBounds } from "./asset-trend/layout";
import { TrendEffects, TrendLines } from "./asset-trend/plot-parts";
import { benchmarkAssetLabel, trendFrame, type AssetTrendChartProps } from "./asset-trend/shared";
import { TrendTooltip } from "./asset-trend/tooltip";
import { TrendValueAxis } from "./asset-trend/value-axis";
import { valuePlot } from "./asset-trend/value-plot";
import { TradeDayLegend, TradeDayMarker } from "./trade-day-marker";

type Plot = NonNullable<ReturnType<typeof benchmarkPlot>> | Exclude<ReturnType<typeof valuePlot>, { empty: unknown }>;

export function AssetTrendChart(props: AssetTrendChartProps) {
  const { ariaLabel, benchmark, currency, currentDay, emptyMessage, formatAmount, historicalSeries,
    isSensitiveHidden, lineType, points, showCurrency, variant = "total" } = props;
  // 选点、悬停和拖动只改变标记，不重建整条曲线、比例尺和提示框。
  const plot = useMemo(() => {
    const input = { ariaLabel, benchmark, currency, currentDay, emptyMessage, formatAmount, historicalSeries,
      isSensitiveHidden, lineType, points, showCurrency };
    return benchmarkPlot(input) ?? valuePlot(input);
  }, [ariaLabel, benchmark, currency, currentDay, emptyMessage, formatAmount, historicalSeries,
    isSensitiveHidden, lineType, points, showCurrency]);

  return (
    <div className={`asset-trend-comparison asset-trend-comparison--${variant}`}>
      {"empty" in plot ? plot.empty : <>
        {benchmark && !benchmark.returnComparison && (
          <div aria-hidden={plot.dataKey !== "assets"} aria-label="已显示曲线" className="investment-performance__benchmark-series">
            <span className="investment-performance__benchmark-series--assets">我的{benchmarkAssetLabel(benchmark)}</span>
            {plot.dataKey === "assets" && benchmark.enabledSymbols.map(symbol => (
              <span key={symbol} className={`investment-performance__benchmark-series--${symbol === ".SPX.US" ? "spx" : "ndx"}`}>
                {marketBenchmarkLabel(symbol)}
              </span>
            ))}
          </div>
        )}
        <TrendChartSurface plot={plot} options={props} />
        <div className="asset-trend-legends">
          <FundingEventLegend points={plot.data} />
          {!isSensitiveHidden && plot.dataKey === "value" && plot.data.some(point => point.tradeSummary) ? (
            <TradeDayLegend className="asset-trend-trade-legend" />
          ) : null}
        </div>
      </>}
    </div>
  );
}

function DayLine({ index, bounds, dashed, muted }: {
  index: number; bounds: TrendBounds; dashed?: boolean; muted?: boolean;
}) {
  if (index < 0) return null;
  const x = bounds.x(index);
  return <line className="recharts-reference-line-line" x1={x} x2={x} y1={bounds.top} y2={bounds.bottom}
    stroke="var(--secondary)" strokeDasharray={dashed ? "4 4" : undefined} strokeOpacity={muted ? 0.5 : undefined} />;
}

function TrendChartSurface({ plot, options }: { plot: Plot; options: AssetTrendChartProps }) {
  const {
    lineType = "monotone", isSensitiveHidden = false, showDotFill = true, showLineGlow = true,
    hoverDay, selectedDay, selectedFrom, valueAxisSide,
  } = options;
  const days = useMemo(() => options.points.map(point => point.day), [options.points]);
  const currency = plot.dataKey === "value" && options.animateCurrencyChange ? options.currency : undefined;
  const frame = trendFrame(options, !!currency);
  const right = valueAxisSide === "right";
  const { chart, probe, width, bounds } = useTrendLayout(frame, plot, days.length, right);
  const { handlers, hit, preview } = useTrendInteraction(days, bounds, options);
  const id = useId();
  const dots = `asset-trend-dots-${id}`;
  const glow = showLineGlow ? `${dots}-glow` : undefined;
  const from = preview?.[0] ?? days.indexOf(selectedFrom ?? "");
  const to = preview?.[1] ?? days.indexOf(selectedDay ?? "");
  const marker = useMemo(() => {
    const last = plot.values.findLastIndex(value => value !== null);
    return last >= 0 && !plot.data[last].events?.length;
  }, [plot]);
  const active = hit && plot.values[hit.index];
  return (
    <div className="total-trend-chart-wrap" ref={chart} style={{ height: frame.height }} {...handlers}>
      <span aria-hidden="true" className="asset-trend-ruler" ref={probe} />
      {!bounds && plot.dataKey === "value" && (
        <InitialTrend data={plot.data} domain={plot.domain} formatValue={plot.formatValue}
          {...frame} type={lineType} side={valueAxisSide} masked={isSensitiveHidden} dots={showDotFill} marker={marker} />
      )}
      {bounds && <>
        <Surface width={width} height={frame.height} role="img" aria-label={plot.ariaLabel} tabIndex={0} style={{ width: "100%" }}>
          <TrendEffects dotsId={dots} glowId={glow} bounds={bounds} />
          <TrendValueAxis bounds={bounds} right={right} currency={currency} masked={isSensitiveHidden} />
          <TrendDateAxis bounds={bounds} days={days} />
          {plot.dataKey === "assets" ? (
            plot.domain[0] <= 0 && plot.domain[1] >= 0 &&
              <line className="recharts-reference-line-line" stroke="var(--line-2)" x1={bounds.left} x2={bounds.right}
                y1={bounds.y(0)} y2={bounds.y(0)} />
          ) : plot.data.at(-1)?.amount != null && <DayLine index={days.length - 1} bounds={bounds} />}
          {from >= 0 && to >= 0 && <>
            <rect x={bounds.x(Math.min(from, to))} y={bounds.top} width={Math.abs(bounds.x(to) - bounds.x(from))}
              height={bounds.bottom - bounds.top} fill="var(--primary)" fillOpacity={0.1} />
            <DayLine bounds={bounds} index={from} dashed />
          </>}
          <DayLine bounds={bounds} index={to} dashed />
          {hoverDay && hoverDay !== selectedDay && !preview && (
            <DayLine bounds={bounds} index={days.indexOf(hoverDay)} muted />
          )}
          {hit && <line className="recharts-tooltip-cursor" stroke="var(--secondary)" strokeDasharray="3 3"
            x1={hit.x} x2={hit.x} y1={bounds.top} y2={bounds.bottom} />}
          <TrendLines values={plot.values} data={plot.data} bounds={bounds} type={lineType}
            showEndMarker={marker} glow={glow} dots={showDotFill ? dots : undefined}
            historical={plot.dataKey === "value" ? plot.historical : undefined}
            comparisons={plot.dataKey === "assets" ? plot.lines : undefined} />
          {!isSensitiveHidden && plot.dataKey === "value" && plot.data.map((point, index) => {
            const value = plot.values[index];
            if (!point.tradeSummary || value == null) return null;
            const x = bounds.x(index);
            const y = bounds.y(value);
            return <TradeDayMarker key={point.day} summary={point.tradeSummary} x={x} y={y} />;
          })}
          {hit && active != null && !plot.data[hit.index].events?.length && (
            <circle cx={bounds.x(hit.index)} cy={bounds.y(active)} r={5}
              fill="var(--trend-ink, var(--display))" stroke="var(--surface)" strokeWidth={2} />
          )}
        </Surface>
        {hit && <TrendTooltip x={bounds.x(hit.index)} y={hit.y} bounds={bounds}>{plot.tooltip(hit.index)}</TrendTooltip>}
      </>}
    </div>
  );
}
