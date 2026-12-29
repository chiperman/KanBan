import { useLayoutEffect, useRef, useState } from "react";
import { useMotionDuration } from "../live-update-motion";
import { TREND_CHART_ANIMATION_DURATION } from "./shared";

type Vertex = { x: number; y: number };

// 按屏幕顺序对齐新旧区间，短的一侧重复顶点，避免扩展、缩短日期区间时折线回绕。
function interpolateTrend(from: Vertex[], to: Vertex[], t: number) {
  const count = Math.max(from.length, to.length);
  const last = Math.max(1, count - 1);
  return Array.from({ length: count }, (_, i) => {
    const a = from[Math.round(i * (from.length - 1) / last)];
    const b = to[Math.round(i * (to.length - 1) / last)];
    return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t };
  });
}

export function useTrendVertices(target: Vertex[]) {
  const motionDuration = useMotionDuration(TREND_CHART_ANIMATION_DURATION);
  const [points, setPoints] = useState(target);
  // 中途切换区间时，从当前屏幕上的顶点继续。首次绘制直接显示真实曲线。
  const current = useRef(target);
  useLayoutEffect(() => {
    const from = current.current;
    if (from === target) return;
    const motion = window.matchMedia("(prefers-reduced-motion: reduce)");
    function render(frame: Vertex[]) {
      current.current = frame;
      setPoints(frame);
    }
    if (!from.length || !target.length || motion.matches ||
      (from.length === target.length && from.every((p, i) => p.x === target[i].x && p.y === target[i].y))) {
      render(target);
      return;
    }
    const duration = motionDuration.current;
    const start = performance.now();
    let request: number;
    function draw(now: number) {
      const t = Math.max(0, (now - start) / duration);
      if (motion.matches || t >= 1) return render(target);
      render(interpolateTrend(from, target, 1 - (1 - t) ** 3));
      request = requestAnimationFrame(draw);
    }
    request = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(request);
  }, [target, motionDuration]);
  return points;
}
