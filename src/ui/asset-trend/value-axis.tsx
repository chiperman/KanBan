import { memo } from "react";
import { useVibeLiveCounter } from "@/ui/vibe/vibe-live-counter";
import { MASKED_TICK, TREND_CHART_ANIMATION_DURATION } from "./shared";
import type { TrendBounds } from "./layout";

type Props = { bounds: TrendBounds; right: boolean; currency?: string; masked: boolean };

function ValueTick({ bounds, right, currency, masked, text, y }: Props & { text: string; y: number }) {
  const counter = useVibeLiveCounter<SVGTextElement>({
    animate: !masked && currency !== undefined,
    transition: currency === undefined ? undefined : { key: currency, durationMs: TREND_CHART_ANIMATION_DURATION },
    value: masked ? MASKED_TICK : text,
  });
  return (
    <g className="asset-trend-axis-tick asset-trend-axis-row" fontSize={12}
      style={{ transform: `translateY(${y}px)`, transitionDuration: currency ? `${TREND_CHART_ANIMATION_DURATION}ms` : "0ms" }}>
      <line aria-hidden="true" stroke="var(--line)" x1={bounds.left} x2={bounds.right} y1={0} y2={0} />
      <text {...counter} x={right ? bounds.right + 8 : bounds.left - 8} y={0}
        dominantBaseline="central" textAnchor={right ? "start" : "end"} fill="var(--secondary)" />
    </g>
  );
}

export const TrendValueAxis = memo(function TrendValueAxis(props: Props) {
  return props.bounds.ticks.map((tick, slot) => <ValueTick key={slot} {...props} {...tick} />);
});
