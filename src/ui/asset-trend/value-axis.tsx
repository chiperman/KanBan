import { useCallback, useLayoutEffect, useState } from "react";
import {
  DefaultZIndexes,
  Text,
  YAxis,
  ZIndexLayer,
  usePlotArea,
  type YAxisTickContentProps,
} from "recharts";

import { useVibeLiveCounter } from "@/ui/vibe/vibe-live-counter";

import { TREND_CHART_ANIMATION_DURATION } from "./shared";

const MASKED_TICK = "••••••";

type AxisRow = { currency?: string; x: YAxisTickContentProps["x"]; y: number; text: string };

function TrendValueTick({
  className,
  currency,
  index,
  payload,
  recordRow,
  text,
  textAnchor,
  verticalAnchor,
  value,
  visibleTicksCount,
  x,
  y,
}: YAxisTickContentProps & {
  currency?: string;
  recordRow?: (index: number, count: number, row: AxisRow) => void;
  text: string;
  value: string;
}) {
  const lineY = payload.coordinate;
  useLayoutEffect(() => {
    recordRow?.(index, visibleTicksCount, { currency, x, y: lineY, text });
  }, [recordRow, index, visibleTicksCount, currency, x, lineY, text]);

  const position = { textAnchor, verticalAnchor, x, y };
  return (
    <g className="asset-trend-axis-tick" fontSize={12}>
      <g aria-hidden="true" className={className} visibility="hidden">
        <Text {...position}>{value.replace(/[0-9]/g, "0")}</Text>
        <Text {...position}>{MASKED_TICK}</Text>
      </g>
      {recordRow ? null : (
        <Text {...position} fill="var(--secondary)">{text}</Text>
      )}
    </g>
  );
}

function TrendAxisReadout({ row, masked }: { row: AxisRow; masked: boolean }) {
  const counter = useVibeLiveCounter<SVGTextElement>({
    animate: !masked && row.currency !== undefined,
    transition: row.currency === undefined
      ? undefined
      : { key: row.currency, durationMs: TREND_CHART_ANIMATION_DURATION },
    value: masked ? MASKED_TICK : row.text,
  });
  return <text {...counter} x={row.x} y={0} dominantBaseline="central" textAnchor="end" fill="var(--secondary)" />;
}

function TrendAxisGrid({ rows, masked }: { rows: AxisRow[]; masked: boolean }) {
  const plot = usePlotArea();
  if (!plot || rows.length === 0) return null;

  const right = plot.x + plot.width;
  const boundaries = [plot.y, plot.y + plot.height].filter(
    (y) => !rows.some((row) => Math.abs(row.y - y) < 0.01),
  );
  return (
    <ZIndexLayer zIndex={DefaultZIndexes.grid}>
      {boundaries.map((y) => (
        <line key={y} aria-hidden="true" stroke="var(--line)" x1={plot.x} x2={right} y1={y} y2={y} />
      ))}
      {/* A slot keeps its identity when the displayed value and its position change. */}
      {rows.map((row, slot) => (
        <g
          key={slot}
          className="asset-trend-axis-tick asset-trend-axis-row"
          fontSize={12}
          style={{ transform: `translateY(${row.y}px)`, transitionDuration: `${TREND_CHART_ANIMATION_DURATION}ms` }}
        >
          <line aria-hidden="true" stroke="var(--line)" x1={plot.x} x2={right} y1={0} y2={0} />
          <TrendAxisReadout row={row} masked={masked} />
        </g>
      ))}
    </ZIndexLayer>
  );
}

export function TrendValueAxis({
  animatedCurrency,
  domain,
  formatValue,
  hide = false,
  isSensitiveHidden,
}: {
  animatedCurrency?: string;
  domain: [number, number];
  formatValue: (value: number) => string;
  hide?: boolean;
  isSensitiveHidden: boolean;
}) {
  const [rows, setRows] = useState<AxisRow[]>([]);
  const recordRow = useCallback((index: number, count: number, row: AxisRow) => {
    setRows((current) => {
      const previous = current[index];
      if (current.length === count && previous?.x === row.x && previous.y === row.y &&
        previous.currency === row.currency && previous.text === row.text) {
        return current;
      }
      const next = current.slice(0, count);
      next[index] = row;
      return next;
    });
  }, []);
  const renderTick = useCallback((props: YAxisTickContentProps) => {
    const value = formatValue(props.payload.value);
    return (
      <TrendValueTick
        {...props}
        currency={animatedCurrency}
        recordRow={animatedCurrency ? recordRow : undefined}
        text={isSensitiveHidden ? MASKED_TICK : value}
        value={value}
      />
    );
  }, [animatedCurrency, formatValue, isSensitiveHidden, recordRow]);

  return (
    <>
      <YAxis
        axisLine={false}
        domain={domain}
        hide={hide}
        tick={renderTick}
        tickFormatter={formatValue}
        tickLine={false}
        width={hide ? 0 : "auto"}
      />
      {animatedCurrency && !hide ? <TrendAxisGrid masked={isSensitiveHidden} rows={rows} /> : null}
    </>
  );
}
