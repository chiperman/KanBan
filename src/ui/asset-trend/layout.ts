import { useLayoutEffect, useMemo, useRef, useState } from "react";
import { getNiceTickValues } from "recharts";
import { CALENDAR_AXIS_HEIGHT, MASKED_TICK, type trendFrame } from "./shared";

// 纵轴保留上下界，最后两个标签之间至少空出一行文字及其间距。
const MIN_TICK_DISTANCE = 24;

type Frame = ReturnType<typeof trendFrame>;
type Scale = { domain: [number, number]; formatValue(value: number): string };

export function useTrendLayout({ height, margin }: Frame, scale: Scale, count: number, rightAxis: boolean) {
  const chart = useRef<HTMLDivElement>(null);
  const probe = useRef<HTMLSpanElement>(null);
  const [size, setSize] = useState({ width: 0, digit: 0 });

  useLayoutEffect(() => {
    const host = chart.current!;
    const ruler = probe.current!;
    function measure() {
      const width = host.clientWidth;
      // 页面使用等宽数字。一次测量也覆盖字体加载和侧栏宽度变化。
      const digit = ruler.getBoundingClientRect().width / 10;
      setSize(last => last.width === width && last.digit === digit ? last : { width, digit });
    }
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(host);
    observer.observe(ruler);
    return () => observer.disconnect();
  }, []);

  const { width, digit } = size;
  const { top, bottom: inset, left: start, right: end } = margin;
  const bottom = height - inset - CALENDAR_AXIS_HEIGHT;
  const [low, high] = scale.domain;
  const span = high - low;
  const { formatValue } = scale;
  const bounds = useMemo(() => {
    if (!width || !count || bottom <= top || !Number.isFinite(span)) return null;
    // 用 Recharts 按跨度定步长，保留实际上下界。图例和资金标记均使用同一组坐标。
    function y(value: number) {
      const t = span > 0 ? (value - low) / span : 0.5;
      return bottom * (1 - t) + top * t;
    }
    const offsets = span > 0 ? getNiceTickValues([0, span], 5, true, "adaptive") : [];
    const ticks = [...offsets.map(n => low + n).filter(n => n < high && y(n) >= top + MIN_TICK_DISTANCE), high]
      .map(value => ({ y: y(value), text: formatValue(value) }));
    const axis = Math.round(Math.max(MASKED_TICK.length, ...ticks.map(tick => tick.text.length)) * digit) + 8;
    const left = start + (rightAxis ? 0 : axis);
    const right = width - end - (rightAxis ? axis : 0);
    if (right <= left) return null;
    const step = (right - left) / Math.max(count - 1, 1);
    const x = (index: number) => count === 1 ? (left + right) / 2 : left + index * step;
    return { left, right, top, bottom, x, y, ticks };
  }, [width, digit, count, rightAxis, top, bottom, start, end, span, low, high, formatValue]);
  return { chart, probe, width, bounds };
}

export type TrendBounds = NonNullable<ReturnType<typeof useTrendLayout>["bounds"]>;
