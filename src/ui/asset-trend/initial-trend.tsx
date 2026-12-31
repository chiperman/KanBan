import { useId } from "react";
import { Curve } from "recharts";

import { TrendDotPattern } from "../trend-dot-pattern";
import { trendSegments } from "./interpolate";
import { MASKED_TICK } from "./shared";
import type { AssetTrendChartProps, ChartDatum } from "./shared";

// 响应式图表在浏览器量出轴宽后才绘制。首帧沿用同一组观测、比例尺和曲线，站内切换直接用交互图。
export function InitialTrend({ data, domain, formatValue, height, margin, axisHeight, type, side, masked, dots, marker, breakOnMissing = false }: {
  data: ChartDatum[];
  domain: [number, number];
  formatValue(value: number): string;
  height: number;
  axisHeight: number;
  breakOnMissing?: boolean;
  margin: { top: number; right: number; bottom: number; left: number };
  masked: boolean;
  dots: boolean;
  marker: boolean;
  type: AssetTrendChartProps["lineType"];
  side: AssetTrendChartProps["valueAxisSide"];
}) {
  const id = useId();
  if (data.length < 2) return null;
  const [low, high] = domain;
  const plotHeight = height - margin.top - margin.bottom - axisHeight;
  if (plotHeight <= 0 || !Number.isFinite(high - low) || high <= low) return null;
  const axisWidth = Math.max(MASKED_TICK.length, formatValue(low).length, formatValue(high).length);
  const axis = `calc(${axisWidth}ch + 8px)`;
  const points = data.flatMap(({ value }, index) => value === null ? [] : [{
    index, x: 1000 * index / (data.length - 1),
    y: plotHeight * (high - value) / (high - low),
  }]);
  if (points.length < 2) return null;
  const last = points.at(-1)!;
  const segments = trendSegments(points, breakOnMissing);
  const right = side === "right";
  return (
    <div className="asset-trend-initial" aria-hidden="true" style={{
      top: margin.top, height: plotHeight,
      left: right ? margin.left : `calc(${margin.left}px + ${axis})`,
      right: right ? `calc(${margin.right}px + ${axis})` : margin.right,
    }}>
      <svg width="100%" height="100%" overflow="visible">
        {[high, low].map((value, index) => (
          <g key={index} transform={`translate(0 ${index * plotHeight})`}>
            <line x2="100%" stroke="var(--line)" />
            <text x={right ? "100%" : 0} dx={right ? 8 : -8} textAnchor={right ? "start" : "end"}
              dominantBaseline="central" fill="var(--secondary)">{masked ? MASKED_TICK : formatValue(value)}</text>
          </g>
        ))}
        {dots && <defs>
          <TrendDotPattern id={id} height={plotHeight} />
          <clipPath id={id + "-area"} clipPathUnits="objectBoundingBox">
            {segments.filter(segment => segment.length > 1).map(segment =>
              <Curve key={segment[0].index} points={segment} type={type} layout="horizontal" baseLine={plotHeight}
                transform={`scale(0.001 ${1 / plotHeight})`} />)}
          </clipPath>
        </defs>}
        <g className="asset-trend-series">
          {dots && <rect width="100%" height="100%" clipPath={`url(#${id}-area)`} fill={`url(#${id})`} />}
          <svg viewBox={`0 0 1000 ${plotHeight}`} preserveAspectRatio="none" overflow="visible">
            {segments.filter(segment => segment.length > 1).map(segment =>
              <Curve key={segment[0].index} className="recharts-line-curve" points={segment} layout="horizontal" type={type}
                stroke="var(--trend-ink, var(--display))" strokeWidth={2} strokeLinecap="round"
                strokeLinejoin="round" fill="none" vectorEffect="non-scaling-stroke" />)}
          </svg>
          {breakOnMissing && segments.filter(segment => segment.length === 1 && (segment[0] !== last || !marker))
            .map(([point]) => <circle key={point.index} cx={`${point.x / 10}%`} cy={point.y} r={3}
              fill="var(--surface)" stroke="var(--trend-ink, var(--display))" />)}
          {marker && <circle cx={`${last.x / 10}%`} cy={last.y} r={5}
            fill="var(--surface)" stroke="var(--trend-ink, var(--display))" strokeWidth={2.4} />}
        </g>
      </svg>
    </div>
  );
}
