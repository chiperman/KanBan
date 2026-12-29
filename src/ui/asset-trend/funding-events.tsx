import { useLayoutEffect, useMemo, useState, type RefObject } from "react";
import type { Vertex } from "./interpolate";
import type { TrendBounds } from "./layout";
import type { AssetTrendChartPoint, AssetTrendEvent } from "./shared";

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

type FundingPath = {
  vertices: Vertex[];
  pathRef: RefObject<SVGPathElement | null>;
  type: string;
};

// 只在缺少估值的日期量取当帧路径。提示和收益数据仍保留空值。
function CurveMarker({ cx, cy, kinds, pathRef, vertices, type }: FundingPath & {
  cx: number;
  cy?: number;
  kinds: AssetTrendEvent["kind"][];
}) {
  const [pathY, setPathY] = useState(cy);
  useLayoutEffect(() => {
    if (cy !== undefined) return;
    const path = pathRef.current;
    const length = path?.getTotalLength();
    if (!path || !length) return setPathY(undefined);
    let lower = 0;
    let upper = length;
    for (let iteration = 0; iteration < 28; iteration++) {
      const middle = (lower + upper) / 2;
      if (path.getPointAtLength(middle).x < cx) lower = middle;
      else upper = middle;
    }
    setPathY(path.getPointAtLength((lower + upper) / 2).y);
  }, [cx, cy, pathRef, vertices, type]);
  return <FundingEventMarker cx={cx} cy={cy ?? pathY} kinds={kinds} />;
}

export function FundingEventOverlay({ points, bounds, ...path }: FundingPath & {
  points: AssetTrendChartPoint[];
  bounds: TrendBounds;
}) {
  const events = useMemo(() => points.flatMap(({ day, events }, index) =>
    events?.length ? [{ day, index, kinds: events.map(event => event.kind) }] : []), [points]);
  const { vertices } = path;
  if (!vertices.length) return null;
  let cursor = 0;
  return events.map(({ day, index, kinds }) => {
    if (index < vertices[0].index || index > vertices[vertices.length - 1].index) return null;
    while (vertices[cursor].index < index) cursor++;
    const vertex = vertices[cursor].index === index ? vertices[cursor] : undefined;
    return (
      <g className="recharts-reference-dot" key={day}>
        <CurveMarker cx={vertex?.x ?? bounds.x(index)} cy={vertex?.y} kinds={kinds} {...path} />
      </g>
    );
  });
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
