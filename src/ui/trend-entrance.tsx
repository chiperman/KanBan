"use client";

import { createContext, useContext, useLayoutEffect, useRef, useState, type AnimationEvent, type ReactNode } from "react";

const SeenTrends = createContext<Set<string> | null>(null);
const reducedMotion = "(prefers-reduced-motion: reduce)";
const animationName = "asset-trend-appear";

export function TrendEntranceProvider({ children }: { children: ReactNode }) {
  const [seen] = useState(() => new Set<string>());
  return <SeenTrends value={seen}>{children}</SeenTrends>;
}

// 记录文档生命周期内已展示的走势。切页、切换指标和展开图都复用这份记录。
export function useTrendEntrance(key: string | undefined, ready: boolean) {
  const seen = useContext(SeenTrends);
  const ref = useRef<HTMLDivElement>(null);
  const [state, setState] = useState<"waiting" | "playing" | "done">("waiting");
  const starts = key !== undefined && ready && state === "waiting" && !seen?.has(key);
  const playing = state === "playing";

  useLayoutEffect(() => {
    if (!starts) return;
    seen?.add(key);
    setState(window.matchMedia(reducedMotion).matches ? "done" : "playing");
  }, [key, seen, starts]);

  useLayoutEffect(() => {
    if (!playing) return;
    // 首屏 CSS 可早于 hydration 完成动画。
    const ended = ref.current?.getAnimations().some(animation =>
      "animationName" in animation && animation.animationName === animationName && animation.playState === "finished");
    const preference = window.matchMedia(reducedMotion);
    if (!ready || ended || preference.matches) {
      setState("done");
      return;
    }
    const finish = () => { if (preference.matches) setState("done"); };
    preference.addEventListener("change", finish);
    return () => preference.removeEventListener("change", finish);
  }, [playing, ready]);

  return {
    ref,
    "data-appearing": ready && (starts || playing) || undefined,
    onAnimationEnd(event: AnimationEvent<HTMLDivElement>) {
      if (event.target === event.currentTarget && event.animationName === animationName) setState("done");
    },
  };
}
