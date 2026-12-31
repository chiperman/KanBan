import { useLayoutEffect, useRef, useState } from "react";
import { useMotionDuration } from "../live-update-motion";
import { TREND_CHART_ANIMATION_DURATION } from "./shared";

export type Vertex = { index: number; x: number; y: number };

export function trendSegments<T extends Pick<Vertex, "index">>(points: T[], breakOnMissing: boolean) {
  if (!breakOnMissing) return points.length ? [points] : [];
  const segments: T[][] = [];
  for (const point of points) {
    const previous = segments.at(-1);
    if (previous && previous.at(-1)!.index + 1 === point.index) previous.push(point);
    else segments.push([point]);
  }
  return segments;
}

type Day = { day: string };

// 日期轴立即更新。相同区间按原日期继承屏幕高度，指数覆盖范围变化也不能按顶点序号错配。
function alignTrendVertices(previous: Vertex[], target: Vertex[]) {
  const heights = new Map(previous.map(point => [point.index, point.y]));
  return target.map(point => ({ ...point, y: heights.get(point.index) ?? point.y }));
}

// 按屏幕顺序对齐新旧区间，短的一侧重复顶点，避免扩展、缩短日期区间时折线回绕。
function interpolateTrend(from: Vertex[], to: Vertex[], t: number) {
  const count = Math.max(from.length, to.length);
  const last = Math.max(1, count - 1);
  return Array.from({ length: count }, (_, i) => {
    const a = from[Math.round(i * (from.length - 1) / last)];
    const b = to[Math.round(i * (to.length - 1) / last)];
    return { index: b.index, x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t };
  });
}

export function useTrendVertices(target: Vertex[], days?: Day[], breakOnMissing = false) {
  const motionDuration = useMotionDuration(TREND_CHART_ANIMATION_DURATION);
  const [frame, setFrame] = useState({ points: target, days });
  // 中途切换区间时，从当前屏幕上的顶点继续。首次绘制直接显示真实曲线。
  const current = useRef(frame);
  const deadline = useRef(0);
  useLayoutEffect(() => {
    const previous = current.current;
    if (previous.points === target && previous.days === days) return;
    // 分段曲线不能在过渡帧借用旧区间的顶点，否则会跨过新缺口。
    if (breakOnMissing && (previous.points.length !== target.length ||
      !days || !previous.days || days.length !== previous.days.length ||
      days.some((day, i) => day.day !== previous.days![i].day) ||
      previous.points.some((point, i) => point.index !== target[i].index))) {
      deadline.current = 0;
      current.current = { points: target, days };
      setFrame(current.current);
      return;
    }
    const previousDays = previous.days;
    const aligned = days && previousDays && days.length === previousDays.length &&
      days.every((point, i) => point.day === previousDays[i].day);
    const from = aligned ? alignTrendVertices(previous.points, target) : previous.points;
    const motion = window.matchMedia("(prefers-reduced-motion: reduce)");
    function render(points: Vertex[]) {
      if (points === target) deadline.current = 0;
      // 区间切换期间的顶点不对应具体日期，不能挂上新数据的资金标记。
      current.current = { points, days: points === target || aligned ? days : undefined };
      setFrame(current.current);
    }
    if (!from.length || !target.length || motion.matches ||
      (from.length === target.length && from.every((p, i) => p.x === target[i].x && p.y === target[i].y))) {
      render(target);
      return;
    }
    if (days) render(from);
    const start = performance.now();
    const end = start + motionDuration.current;
    // 连续报价追到最新坐标，但不会一次次延后这一轮的结束时间。
    deadline.current = deadline.current > start ? Math.min(end, deadline.current) : end;
    const duration = deadline.current - start;
    let request: number;
    function draw(now: number) {
      const t = Math.max(0, (now - start) / duration);
      if (motion.matches || t >= 1) return render(target);
      render(interpolateTrend(from, target, 1 - (1 - t) ** 3));
      request = requestAnimationFrame(draw);
    }
    request = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(request);
  }, [target, days, motionDuration, breakOnMissing]);
  return { points: frame.points, aligned: !!frame.days };
}
