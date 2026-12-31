import { memo } from "react";
import type { TrendBounds } from "./layout";

type CalendarDateTick = {
  index: number;
  label: string;
  year: string | null;
  textAnchor: "start" | "middle" | "end";
};

export function calendarAssetTrendTicks(
  days: readonly string[],
  plotWidth: number,
): CalendarDateTick[] {
  if (days.length === 0) return [];
  const first = days[0];
  const last = days.at(-1)!;
  const spanDays = (Date.parse(last) - Date.parse(first)) / 86_400_000;
  const monthly = spanDays > 62;
  const width = Math.max(0, plotWidth);
  const minGap = monthly ? 44 : 56;
  const steps = monthly ? [1, 2, 3, 6, 12, 24, 60, 120] : [1, 2, 3, 7, 14, 28, 56];
  const position = (index: number) =>
    days.length === 1 ? width / 2 : (index / (days.length - 1)) * width;
  const candidatesForStep = (step: number) =>
    days.flatMap((day, index) => {
      if (index === 0) return [{ day, index }];
      if (monthly) {
        const month = Number(day.slice(5, 7)) - 1;
        const monthIndex = Number(day.slice(0, 4)) * 12 + month;
        return day.slice(0, 7) !== days[index - 1].slice(0, 7) && monthIndex % step === 0
          ? [{ day, index }]
          : [];
      }
      const offset = (Date.parse(day) - Date.parse(first)) / 86_400_000;
      return offset % step === 0 || day.endsWith("-01-01") || index === days.length - 1
        ? [{ day, index }]
        : [];
    });
  // Measure actual calendar spacing so February does not break an otherwise monthly cadence.
  const step =
    steps.find((value) => {
      if (!monthly) return (spanDays / value) * minGap <= width;
      const regularTicks = candidatesForStep(value).slice(1);
      return regularTicks
        .slice(1)
        .every(
          (tick, index) => position(tick.index) - position(regularTicks[index].index) >= minGap,
        );
    }) ?? steps.at(-1)!;
  const candidates = candidatesForStep(step);
  const selected: typeof candidates = [];
  for (const candidate of candidates) {
    const previous = selected.at(-1);
    if (previous && position(candidate.index) - position(previous.index) < minGap) {
      const entersYear = candidate.day.slice(0, 4) !== previous.day.slice(0, 4);
      const finalDay = !monthly && candidate.day === last && selected.length > 1;
      if (!entersYear && !finalDay) continue;
      // Keep the year boundary (or short-range endpoint), not a nearby redundant label.
      selected.pop();
    }
    selected.push(candidate);
  }
  return selected.map(({ day, index }, tickIndex) => ({
    index,
    label: monthly ? `${Number(day.slice(5, 7))}月` : day.slice(5).replace("-", "."),
    year:
      tickIndex === 0 || day.slice(0, 4) !== selected[tickIndex - 1].day.slice(0, 4)
        ? day.slice(0, 4)
        : null,
    textAnchor:
      position(index) < minGap / 2
        ? "start"
        : position(index) > width - minGap / 2
          ? "end"
          : "middle",
  }));
}

export const TrendDateAxis = memo(function TrendDateAxis({ days, bounds, offset = 0 }: {
  days: string[]; bounds: TrendBounds; offset?: number;
}) {
  const { left, right, x } = bounds;
  const bottom = bounds.bottom + offset;
  const ticks = calendarAssetTrendTicks(days, right - left);
  return (
    <g className="recharts-xAxis" fontFamily="var(--f-mono)" fontSize={12} fill="var(--secondary)">
      <line x1={left} x2={right} y1={bottom} y2={bottom} stroke="var(--line-2)" />
      {ticks.map(({ index, label, textAnchor, year }) => {
        const at = x(index);
        return <g key={days[index]}>
          <line x1={at} x2={at} y1={bottom} y2={bottom + 6} stroke="var(--line-2)" />
          <text className="recharts-cartesian-axis-tick-value" x={at} y={bottom + 8} dy="0.71em" textAnchor={textAnchor}>
            <tspan x={at}>{label}</tspan>
            {year && <tspan x={at} dy="1.5em">{year}</tspan>}
          </text>
        </g>;
      })}
    </g>
  );
});
