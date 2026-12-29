import { useLayoutEffect, useRef, useState } from "react";
import { TREND_CHART_ANIMATION_DURATION } from "./shared";

export type TrendVertex = { x: number; y: number };

export function alignedVertexIndex(index: number, count: number, targetCount: number) {
  return Math.round(index * (targetCount - 1) / Math.max(1, count - 1));
}

// 按屏幕顺序对齐新旧区间，短的一侧重复顶点，避免扩展、缩短日期区间时折线回绕。
function interpolateTrend(from: TrendVertex[], to: TrendVertex[], t: number) {
  const count = Math.max(from.length, to.length);
  return Array.from({ length: count }, (_, i) => {
    const a = from[alignedVertexIndex(i, count, from.length)];
    const b = to[alignedVertexIndex(i, count, to.length)];
    return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t };
  });
}

export function useTrendVertices(target: TrendVertex[]) {
  const [points, setPoints] = useState(target);
  // 中途切换区间时，从当前屏幕上的顶点继续。首次绘制直接显示真实曲线。
  const current = useRef(target);
  useLayoutEffect(() => {
    const from = current.current;
    if (from === target) return;
    const motion = window.matchMedia("(prefers-reduced-motion: reduce)");
    function render(frame: TrendVertex[]) {
      current.current = frame;
      setPoints(frame);
    }
    if (!from.length || !target.length || motion.matches ||
      (from.length === target.length && from.every((p, i) => p.x === target[i].x && p.y === target[i].y))) {
      render(target);
      return;
    }
    const start = performance.now();
    let request: number;
    function draw(now: number) {
      const t = Math.max(0, (now - start) / TREND_CHART_ANIMATION_DURATION);
      if (motion.matches || t >= 1) return render(target);
      render(interpolateTrend(from, target, 1 - (1 - t) ** 3));
      request = requestAnimationFrame(draw);
    }
    request = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(request);
  }, [target]);
  return points;
}
