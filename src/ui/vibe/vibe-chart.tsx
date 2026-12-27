"use client";

import { Sector } from "recharts";
import type { ReactNode } from "react";

type Slice = { key: string; percent: number; tone?: string };

// 交互状态由环图和明细列表共享，键盘和读屏通过列表操作同一组数据。
export function VibeChart({ slices, activeKey, onHighlight, onSelect, children }: {
  slices: readonly Slice[];
  activeKey?: string;
  onHighlight(key: string | null): void;
  onSelect(key: string): void;
  children: ReactNode;
}) {
  const data = slices.filter(slice => slice.percent > 0);
  const total = data.reduce((sum, slice) => sum + slice.percent, 0);
  const hasActiveSlice = data.some(slice => slice.key === activeKey);
  let endAngle = 90;
  return (
    <div className="vibe-chart" aria-hidden="true">
      <svg viewBox="0 0 300 300" width="100%" height="100%">
        {data.map(slice => {
          const startAngle = endAngle;
          endAngle -= 360 * slice.percent / total;
          const active = slice.key === activeKey;
          const middle = -(startAngle + endAngle) * Math.PI / 360;
          return (
            <g key={slice.key} className="vibe-chart__slice" data-source-tone={slice.tone}
              data-dimmed={hasActiveSlice && !active ? true : undefined}
              onMouseEnter={() => onHighlight(slice.key)}
              onMouseLeave={() => onHighlight(null)}
              onClick={() => onSelect(slice.key)}>
              <Sector cx={150} cy={150} startAngle={startAngle} endAngle={endAngle}
                innerRadius={112.5} outerRadius={135} stroke="none" fill="currentColor" />
              {active && slice.percent < 1 && (
                <circle cx={150 + 141 * Math.cos(middle)} cy={150 + 141 * Math.sin(middle)}
                  r={3} fill="currentColor" pointerEvents="none" />
              )}
            </g>
          );
        })}
      </svg>
      <div className="vibe-chart__center">{children}</div>
    </div>
  );
}
