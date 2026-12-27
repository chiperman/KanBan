import { useLayoutEffect, useState, type RefObject } from "react";
import type { TrendBounds } from "./layout";

import { type AssetTrendChartPoint, type AssetTrendEvent } from "./shared";

export function FundingEventMarker({
  cx,
  cy,
  kinds,
}: {
  cx?: number;
  cy?: number;
  kinds: AssetTrendEvent["kind"][];
}) {
  if (cx === undefined || cy === undefined) return <g />;
  const deposit = kinds.includes("deposit");
  const withdrawal = kinds.includes("withdrawal");
  const radius = withdrawal ? (deposit ? 6 : 4.5) : deposit ? 4 : 2.5;

  return (
    <g aria-hidden="true" pointerEvents="none">
      <circle cx={cx} cy={cy} fill="var(--surface)" r={radius + 2.5} />
      <circle
        cx={cx}
        cy={cy}
        fill={withdrawal ? "var(--surface)" : deposit ? "var(--display)" : "var(--secondary)"}
        r={radius}
        stroke={withdrawal ? "var(--display)" : "none"}
        strokeWidth={1.5}
      />
      {deposit && withdrawal ? <circle cx={cx} cy={cy} fill="var(--display)" r={3} /> : null}
    </g>
  );
}

type CurveFundingMarker = {
  day: string;
  cx: number;
  cy: number;
  kinds: AssetTrendEvent["kind"][];
};

// 真实估值走共用坐标。估值空缺时只从已绘制的路径量取标记位置，提示和收益数据仍保留空值。
export function FundingEventOverlay({ points, values, bounds, pathRef, type }: {
  points: AssetTrendChartPoint[];
  values: (number | null)[];
  bounds: TrendBounds;
  pathRef: RefObject<SVGPathElement | null>;
  type: string;
}) {
  const [markers, setMarkers] = useState<CurveFundingMarker[]>([]);
  useLayoutEffect(() => {
    const first = values.findIndex(value => value !== null);
    const last = values.findLastIndex(value => value !== null);
    const path = pathRef.current;
    const nextMarkers: CurveFundingMarker[] = [];
    for (let i = first; i >= 0 && i <= last; i++) {
      const { day, events } = points[i];
      if (!events?.length) continue;
      const cx = bounds.x(i);
      const value = values[i];
      let cy: number;
      if (value === null) {
        const length = path?.getTotalLength();
        if (!path || !length) continue;
        let lower = 0;
        let upper = length;
        for (let iteration = 0; iteration < 28; iteration++) {
          const middle = (lower + upper) / 2;
          if (path.getPointAtLength(middle).x < cx) lower = middle;
          else upper = middle;
        }
        cy = path.getPointAtLength((lower + upper) / 2).y;
      } else cy = bounds.y(value);
      nextMarkers.push({ day, cx, cy, kinds: events.map(event => event.kind) });
    }
    setMarkers(nextMarkers);
  }, [points, values, bounds, pathRef, type]);

  return markers.map(marker => (
    <g className="recharts-reference-dot" key={marker.day}><FundingEventMarker {...marker} /></g>
  ));
}

export function FundingEventLegend({ points }: { points: AssetTrendChartPoint[] }) {
  if (!points.some((point) => point.events?.some((event) => event.kind !== "opening"))) return null;

  return (
    <div aria-label="资金标记" className="asset-trend-event-legend">
      {(["deposit", "withdrawal"] as const).map((kind) => (
        <span key={kind}>
          <svg aria-hidden="true" height={16} viewBox="0 0 20 20" width={16}>
            <FundingEventMarker cx={10} cy={10} kinds={[kind]} />
          </svg>
          {kind === "deposit" ? "入金" : "出金"}
        </span>
      ))}
    </div>
  );
}
