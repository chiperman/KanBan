import { useLayoutEffect, useMemo, useRef, useState } from "react";
import { Curve } from "recharts";
import type { Vertex } from "./interpolate";
import type { TrendBounds } from "./layout";
import type { AssetTrendChartPoint, AssetTrendChartProps, AssetTrendEvent } from "./shared";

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

type LineType = NonNullable<AssetTrendChartProps["lineType"]>;

// 只在缺少估值的日期量取当帧路径。提示和收益数据仍保留空值。
function CurveMarker({ cx, cy, kinds, segment, type }: {
  cx: number;
  cy?: number;
  kinds: AssetTrendEvent["kind"][];
  segment?: Vertex[];
  type: LineType;
}) {
  const pathRef = useRef<SVGPathElement>(null);
  const [pathY, setPathY] = useState(cy);
  useLayoutEffect(() => {
    if (!segment) return;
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
  }, [cx, segment, type]);
  return (
    <g className="recharts-reference-dot">
      {segment && <defs><Curve pathRef={pathRef} points={segment} type={type} layout="horizontal" /></defs>}
      <FundingEventMarker cx={cx} cy={cy ?? pathY} kinds={kinds} />
    </g>
  );
}

export function FundingEventOverlay({ points, bounds, vertices, type }: {
  points: AssetTrendChartPoint[];
  vertices: Vertex[];
  type: LineType;
  bounds: TrendBounds;
}) {
  const events = useMemo(() => points.flatMap(({ day, events }, index) =>
    events?.length ? [{ day, index, kinds: events.map(event => event.kind) }] : []), [points]);
  if (!vertices.length) return null;
  let cursor = 0;
  return events.map(({ day, index, kinds }) => {
    if (index < vertices[0].index || index > vertices[vertices.length - 1].index) return null;
    while (vertices[cursor].index < index) cursor++;
    const vertex = vertices[cursor].index === index ? vertices[cursor] : undefined;
    // monotone 两端的切线各依赖一个相邻顶点，取四点即可复现这一段，避免每帧遍历整条历史路径。
    const segment = vertex ? undefined : vertices.slice(Math.max(0, cursor - 2), cursor + 2);
    return <CurveMarker key={day} cx={vertex?.x ?? bounds.x(index)} cy={vertex?.y}
      kinds={kinds} segment={segment} type={type} />;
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

export function FundingAxisMarkers({ points, bounds, onSelect }: {
  points: AssetTrendChartPoint[];
  bounds: TrendBounds;
  onSelect?: (day: string) => void;
}) {
  return points.map(({ day, events }, index) => {
    if (!events?.length) return null;
    const kinds = events.map(event => event.kind);
    const label = day + " " + [...new Set(kinds)].map(kind =>
      kind === "deposit" ? "入金" : kind === "withdrawal" ? "出金" : "期初本金").join("、");
    const shape = <svg aria-hidden="true" width={20} height={20} viewBox="0 0 20 20">
      <FundingEventMarker cx={10} cy={10} kinds={kinds} />
    </svg>;
    const style = { left: bounds.x(index), top: bounds.bottom + 8 };
    return onSelect ?
      <button key={day} className="asset-trend-funding-point" type="button"
        aria-label={label} style={style} onFocus={event => event.stopPropagation()}
        onPointerDown={event => event.stopPropagation()} onClick={() => onSelect(day)}>{shape}</button> :
      <span key={day} aria-hidden className="asset-trend-funding-point" style={style}>{shape}</span>;
  });
}
