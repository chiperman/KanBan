"use client";

import { useId, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { Surface } from "recharts";
import { marketBenchmarkLabel } from "@/domain/market-benchmark";
import { benchmarkPlot } from "./asset-trend/benchmark-plot";
import { TrendDateAxis } from "./asset-trend/date-axis";
import { FundingAxisMarkers, FundingEventLegend } from "./asset-trend/funding-events";
import { InitialTrend } from "./asset-trend/initial-trend";
import { useTrendInteraction } from "./asset-trend/interaction";
import { useTrendLayout, type TrendBounds } from "./asset-trend/layout";
import { TrendEffects, TrendLines } from "./asset-trend/plot-parts";
import { benchmarkAssetLabel, FUNDING_AXIS_HEIGHT, trendFrame, type AssetTrendChartProps } from "./asset-trend/shared";
import { TrendTooltip } from "./asset-trend/tooltip";
import { TrendValueAxis } from "./asset-trend/value-axis";
import { valuePlot } from "./asset-trend/value-plot";

type Plot = NonNullable<ReturnType<typeof benchmarkPlot>> | Exclude<ReturnType<typeof valuePlot>, { empty: unknown }>;

export function AssetTrendChart({ onFirstPlot, reserveSpace, status, ...props }: AssetTrendChartProps & {
  onFirstPlot?(): void;
  reserveSpace?: boolean;
  status?: ReactNode;
}) {
  const { ariaLabel, benchmark, currency, currentDay, emptyMessage, formatAmount, historicalSeries,
    fundingOnAxis, isSensitiveHidden, lineType, points, showCurrency, variant = "total" } = props;
  // 选点、悬停和拖动只改变标记，不重建整条曲线、比例尺和提示框。
  const plot = useMemo(() => {
    const input = { ariaLabel, benchmark, currency, currentDay, emptyMessage, formatAmount, historicalSeries,
      fundingOnAxis, isSensitiveHidden, lineType, points, showCurrency };
    return benchmarkPlot(input) ?? valuePlot(input);
  }, [ariaLabel, benchmark, currency, currentDay, emptyMessage, formatAmount, historicalSeries,
    fundingOnAxis, isSensitiveHidden, lineType, points, showCurrency]);
  const host = useRef<HTMLDivElement>(null);
  const [entrance, setEntrance] = useState<"waiting" | "playing" | "done">("waiting");
  const starts = entrance === "waiting" && !!onFirstPlot && !status && !("empty" in plot) &&
    (hasTrendCurve(plot.values, props.breakOnMissing) ||
      (plot.dataKey === "assets" ? plot.lines.some(line => hasTrendCurve(line.values, false)) :
        !!plot.historical && hasTrendCurve(plot.historical.values, props.breakOnMissing)));
  const playing = entrance === "playing";
  const message = status || ("empty" in plot ? plot.empty : null);

  useLayoutEffect(() => {
    if (!starts) return;
    onFirstPlot?.();
    setEntrance(window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "done" : "playing");
  }, [starts, onFirstPlot]);

  useLayoutEffect(() => {
    if (!playing) return;
    // 首屏样式可能先于交互脚本执行，补收已经在 hydration 前结束的动画。
    const ended = host.current?.getAnimations().some(animation =>
      "animationName" in animation && animation.animationName === "asset-trend-appear" && animation.playState === "finished");
    if (ended) {
      setEntrance("done");
      return;
    }
    const motion = window.matchMedia("(prefers-reduced-motion: reduce)");
    function stopIfReduced() {
      if (motion.matches) setEntrance("done");
    }
    stopIfReduced();
    motion.addEventListener("change", stopIfReduced);
    return () => motion.removeEventListener("change", stopIfReduced);
  }, [playing]);

  return (
    <div className={`asset-trend-comparison asset-trend-comparison--${variant}`} ref={host}
      data-appearing={starts || playing || undefined}
      onAnimationEnd={event => {
        if (event.target === event.currentTarget) setEntrance("done");
      }}>
      {message && (reserveSpace || status ? <TrendChartPlaceholder options={props}>{message}</TrendChartPlaceholder> : message)}
      {!status && !("empty" in plot) && <>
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
        <FundingEventLegend points={plot.data} />
      </>}
    </div>
  );
}

function hasTrendCurve(values: (number | null)[], breakOnMissing = false) {
  return breakOnMissing
    ? values.some((value, index) => Number.isFinite(value) && Number.isFinite(values[index - 1]))
    : values.filter(Number.isFinite).length >= 2;
}

function TrendChartPlaceholder({ options, children }: { options: AssetTrendChartProps; children: ReactNode }) {
  const { height, margin, axisHeight } = trendFrame(options, !!options.animateCurrencyChange);
  return <div className="total-trend-chart-wrap asset-trend-placeholder" style={{
    minHeight: height,
    "--chart-top": `${margin.top}px`,
    "--chart-right": `${margin.right}px`,
    "--chart-bottom": `${margin.bottom + axisHeight}px`,
    "--chart-left": `${margin.left}px`,
  } as CSSProperties}>
    <div className="asset-trend-placeholder__message">{children}</div>
  </div>;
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
    hoverDay, selectedDay, selectedFrom, valueAxisSide, breakOnMissing, fundingOnAxis, onSelectFunding,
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
    return last >= 0 && (fundingOnAxis || !plot.data[last].events?.length);
  }, [plot, fundingOnAxis]);
  const active = hit && plot.values[hit.index];
  const emptyReading = plot.dataKey === "value" && plot.emptyReading;
  return (
    <div className="total-trend-chart-wrap" ref={chart}
      style={options.tooltipDetail ? { minHeight: frame.height } : { height: frame.height }} {...handlers}>
      <span aria-hidden="true" className="asset-trend-ruler" ref={probe} />
      {!bounds && plot.dataKey === "value" && (
        <InitialTrend data={plot.data} domain={plot.domain} formatValue={plot.formatValue}
          {...frame} type={lineType} side={valueAxisSide} masked={isSensitiveHidden} dots={showDotFill}
          marker={marker} breakOnMissing={breakOnMissing} />
      )}
      {bounds && <>
        <Surface width={width} height={frame.height} role="img" aria-label={plot.ariaLabel} tabIndex={0} style={{ width: "100%" }}>
          <TrendEffects dotsId={dots} glowId={glow} bounds={bounds} />
          {!emptyReading && <TrendValueAxis bounds={bounds} right={right} currency={currency} masked={isSensitiveHidden} />}
          <TrendDateAxis bounds={bounds} days={days} offset={fundingOnAxis ? FUNDING_AXIS_HEIGHT : 0} />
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
          <g className="asset-trend-series">
            <TrendLines values={plot.values} data={plot.data} bounds={bounds} type={lineType}
              showEndMarker={marker} glow={glow} dots={showDotFill ? dots : undefined}
              historical={plot.dataKey === "value" ? plot.historical : undefined}
              comparisons={plot.dataKey === "assets" ? plot.lines : undefined}
              breakOnMissing={breakOnMissing} fundingOnAxis={fundingOnAxis} />
          </g>
          {hit && active != null && (fundingOnAxis || !plot.data[hit.index].events?.length) && (
            <circle cx={bounds.x(hit.index)} cy={bounds.y(active)} r={5}
              fill="var(--trend-ink, var(--display))" stroke="var(--surface)" strokeWidth={2} />
          )}
        </Surface>
        {emptyReading && <p className="trend-empty asset-trend-no-reading">{emptyReading}</p>}
        {fundingOnAxis && <FundingAxisMarkers points={plot.data} bounds={bounds} onSelect={onSelectFunding} />}
        {hit && <TrendTooltip x={bounds.x(hit.index)} y={hit.y} bounds={bounds}
          detailKey={options.tooltipDetail && options.ariaLabel + days[hit.index]}>
          {plot.tooltip(hit.index, options.tooltipDetail?.(days[hit.index], !!hit.touch))}
        </TrendTooltip>}
      </>}
    </div>
  );
}
