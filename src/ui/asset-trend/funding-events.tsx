import { useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Curve } from "recharts";
import { VibeButton } from "../vibe/vibe-button";
import { VibeDialog } from "../vibe/vibe-dialog";
import { FundingEventReadout } from "./tooltip";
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


const FUNDING_STYLES = [
  { label: "入金", kinds: ["deposit"] },
  { label: "出金", kinds: ["withdrawal"] },
  { label: "同日出入金", kinds: ["deposit", "withdrawal"] },
] satisfies { label: string; kinds: AssetTrendEvent["kind"][] }[];

function fundingLabel(kinds: AssetTrendEvent["kind"][]) {
  return kinds.includes("deposit") ? FUNDING_STYLES[kinds.includes("withdrawal") ? 2 : 0].label :
    kinds.includes("withdrawal") ? FUNDING_STYLES[1].label : "期初本金";
}

function FundingSymbol({ kinds }: { kinds: AssetTrendEvent["kind"][] }) {
  return <svg aria-hidden="true" width={16} height={16} viewBox="0 0 20 20">
    <FundingEventMarker cx={10} cy={10} kinds={kinds} />
  </svg>;
}

export function FundingEventLegend({ points }: { points: AssetTrendChartPoint[] }) {
  if (!points.some(point => point.events?.some(event => event.kind !== "opening"))) return null;
  return <div aria-label="资金标记" className="asset-trend-event-legend">
    {FUNDING_STYLES.map(({ kinds, label }) => <span key={label}><FundingSymbol kinds={kinds} />{label}</span>)}
  </div>;
}

// 资金日保持精确的横轴位置。相邻触点放不下时合用一个目标，展开后逐日核对。
const TARGET = 24;
type FundingDay = { day: string; x: number; kinds: AssetTrendEvent["kind"][]; events: AssetTrendEvent[] };

export function FundingAxisMarkers({ points, bounds, onSelect, onHover, formatAmount, masked }: {
  points: AssetTrendChartPoint[];
  bounds: TrendBounds;
  onSelect?: (day: string) => void;
  onHover(day?: string): void;
  formatAmount(value: string): string;
  masked: boolean;
}) {
  const groups = useMemo(() => {
    const groups: FundingDay[][] = [];
    points.forEach(({ day, events }, index) => {
      if (!events?.length) return;
      const mark = { day, x: bounds.x(index), kinds: events.map(event => event.kind), events };
      const group = groups.at(-1);
      if (group && mark.x - group.at(-1)!.x < TARGET) group.push(mark);
      else groups.push([mark]);
    });
    return groups;
  }, [points, bounds]);
  const [opened, setOpened] = useState<{ first: string; last: string }>();
  const dialogId = useId();
  const group = opened && groups.find(rows => rows[0].day === opened.first && rows.at(-1)!.day === opened.last);
  const centerY = bounds.bottom + 8;
  function close() { setOpened(undefined); }
  return <>
    <svg className="asset-trend-funding-marks" aria-hidden="true">
      {groups.flatMap(rows => rows.map(({ day, x, kinds }) => <g key={day} data-funding-day={day}>
        {rows.length === 1 ? <FundingEventMarker cx={x} cy={centerY} kinds={kinds} /> :
          <line x1={x} x2={x} y1={centerY - 3} y2={centerY + 3} stroke="var(--display)" />}
      </g>))}
    </svg>
    {groups.map(rows => {
      const first = rows[0];
      const last = rows.at(-1)!;
      const dense = rows.length > 1;
      return <button key={first.day} type="button" className="asset-trend-funding-target"
        aria-label={dense ? `${first.day} 至 ${last.day}，${rows.length} 个资金日` : `${first.day} ${fundingLabel(first.kinds)}`}
        aria-haspopup={dense || !onSelect ? "dialog" : undefined}
        style={{ left: (first.x + last.x) / 2, top: centerY, width: last.x - first.x + TARGET }}
        onFocus={event => { event.stopPropagation(); onHover(dense ? undefined : first.day); }}
        onPointerEnter={() => onHover(dense ? undefined : first.day)}
        onPointerMove={event => event.stopPropagation()}
        onPointerLeave={() => onHover()}
        onPointerDown={event => event.stopPropagation()}
        onDoubleClick={event => event.stopPropagation()}
        onClick={() => {
          if (!dense && onSelect) onSelect(first.day);
          else setOpened({ first: first.day, last: last.day });
        }} />;
    })}
    {group && <VibeDialog title={group.length === 1 ? `${group[0].day} 出入金` : "区间出入金"} titleId={dialogId}
      onClose={close} actions={<VibeButton type="button" onClick={close}>关闭</VibeButton>}>
      <div className="asset-trend-funding-days">
        {group.map(({ day, kinds, events }) => <section key={day}>
          {group.length > 1 && <div className="asset-trend-funding-day">
            <FundingSymbol kinds={kinds} />
            {onSelect ? <VibeButton type="button" variant="text" onClick={() => { close(); onSelect(day); }}>
              {day} {fundingLabel(kinds)}
            </VibeButton> : <span>{day} {fundingLabel(kinds)}</span>}
          </div>}
          <FundingEventReadout events={events} formatAmount={formatAmount} masked={masked} />
        </section>)}
      </div>
    </VibeDialog>}
  </>;
}
