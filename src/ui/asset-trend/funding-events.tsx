import { useLayoutEffect, useMemo, useRef, useState } from "react";
import { Curve } from "recharts";

import { alignedVertexIndex, type TrendVertex } from "./interpolate";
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

// 只在有观测的范围内定位。缺估值日保留它在相邻两个顶点之间的横向比例。
function fundingAnchors(points: AssetTrendChartPoint[], values: (number | null)[], frameCount: number) {
  const indices = values.flatMap((value, i) => value === null ? [] : [i]);
  const last = indices.at(-1);
  if (!frameCount || last === undefined) return [];
  let vertex = -1;
  return points.flatMap(({ day, events }, i) => {
    if (indices[vertex + 1] === i) vertex++;
    if (!events?.length || vertex < 0 || i > last) return [];
    const left = alignedVertexIndex(vertex, indices.length, frameCount);
    const observed = indices[vertex] === i;
    const right = observed ? left : alignedVertexIndex(vertex + 1, indices.length, frameCount);
    const fraction = observed ? 0 : (i - indices[vertex]) / (indices[vertex + 1] - indices[vertex]);
    return [{ day, kinds: events.map(event => event.kind), left, right, fraction }];
  });
}

type FundingCurve = {
  vertices: TrendVertex[];
  type: NonNullable<AssetTrendChartProps["lineType"]>;
};

// 单调曲线每段的两端斜率只依赖各自相邻顶点。用相同线型量取局部路径，避免逐帧扫描整段历史。
function GapMarker({ vertices, type, cx, kinds }: FundingCurve & {
  cx: number;
  kinds: AssetTrendEvent["kind"][];
}) {
  const path = useRef<SVGPathElement>(null);
  const [cy, setCy] = useState<number>();
  useLayoutEffect(() => {
    const curve = path.current!;
    let lower = 0;
    let upper = curve.getTotalLength();
    while (upper - lower > 0.01) {
      const middle = (lower + upper) / 2;
      if (curve.getPointAtLength(middle).x < cx) lower = middle;
      else upper = middle;
    }
    setCy(curve.getPointAtLength((lower + upper) / 2).y);
  }, [vertices, cx, type]);
  return <>
    <defs><Curve pathRef={path} points={vertices} type={type} layout="horizontal" /></defs>
    <FundingEventMarker cx={cx} cy={cy} kinds={kinds} />
  </>;
}

// 资金点跟随主线当前帧。缺估值时只量取绘图位置，提示和收益数据仍保留空值。
export function FundingEventOverlay({ points, values, vertices, type }: FundingCurve & {
  points: AssetTrendChartPoint[];
  values: (number | null)[];
}) {
  const anchors = useMemo(() => fundingAnchors(points, values, vertices.length), [points, values, vertices.length]);
  return anchors.map(({ day, kinds, left, right, fraction }) => {
    const a = vertices[left];
    const cx = a.x + (vertices[right].x - a.x) * fraction;
    // 区间缩短时，两个目标顶点之间可能仍有未收拢的旧顶点。
    let index = left;
    while (index < right && vertices[index + 1].x <= cx) index++;
    const point = vertices[index];
    return (
      <g className="recharts-reference-dot" key={day}>
        {point.x === cx ? (
          <FundingEventMarker cx={cx} cy={point.y} kinds={kinds} />
        ) : (
          <GapMarker vertices={vertices.slice(Math.max(0, index - 1), index + 3)} type={type} cx={cx} kinds={kinds} />
        )}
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
