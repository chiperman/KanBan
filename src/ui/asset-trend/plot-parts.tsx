import { Fragment, memo, useMemo } from "react";
import { Curve } from "recharts";

import { TrendDotPattern } from "@/ui/trend-dot-pattern";
import { FundingEventOverlay } from "./funding-events";
import { trendSegments, useTrendVertices } from "./interpolate";
import type { TrendBounds } from "./layout";
import type { AssetTrendChartPoint, AssetTrendChartProps } from "./shared";

export type TrendLine = {
  values: (number | null)[];
  stroke: string;
  type?: AssetTrendChartProps["lineType"];
  strokeDasharray?: string;
  strokeWidth?: number;
};

function useLinePoints(bounds: TrendBounds, values: TrendLine["values"], data?: AssetTrendChartPoint[], breakOnMissing = false) {
  const target = useMemo(() => values.flatMap((value, i) => value === null ? [] :
    [{ index: i, x: bounds.x(i), y: bounds.y(value) }]), [bounds, values]);
  return useTrendVertices(target, data, breakOnMissing);
}

const ComparisonLine = memo(function ComparisonLine({ bounds, line, historical, data, breakOnMissing = false }: {
  bounds: TrendBounds;
  line: TrendLine;
  historical?: boolean;
  data?: AssetTrendChartPoint[];
  breakOnMissing?: boolean;
}) {
  const { points } = useLinePoints(bounds, line.values, data, breakOnMissing);
  return trendSegments(points, breakOnMissing).map(segment => {
    const [first] = segment;
    if (segment.length === 1) return historical ?
      <circle key={first.index} cx={first.x} cy={first.y} r={3} fill="var(--surface)" stroke={line.stroke} /> : null;
    return <Curve key={first.index} className="recharts-line-curve"
      points={segment} type={line.type ?? "monotone"}
      layout="horizontal" fill="none" stroke={line.stroke} strokeWidth={line.strokeWidth ?? 2.4}
      strokeDasharray={line.strokeDasharray} strokeLinecap="round" strokeLinejoin="round" />;
  });
});

const ink = "var(--trend-ink, var(--display))";

export const TrendLines = memo(function TrendLines({
  bounds, values, type, glow, dots, data, showEndMarker, historical, comparisons, breakOnMissing = false, fundingOnAxis = false,
}: {
  bounds: TrendBounds;
  values: TrendLine["values"];
  type: NonNullable<TrendLine["type"]>;
  glow?: string;
  dots?: string;
  data: AssetTrendChartPoint[];
  showEndMarker: boolean;
  historical?: TrendLine | null;
  comparisons?: TrendLine[];
  breakOnMissing?: boolean;
  fundingOnAxis?: boolean;
}) {
  const funded = useMemo(() => !fundingOnAxis && data.some(point => point.events?.length), [data, fundingOnAxis]);
  const { points, aligned } = useLinePoints(bounds, values, funded || breakOnMissing ? data : undefined, breakOnMissing);
  const end = points.at(-1);
  return (
    <>
      {historical && <ComparisonLine line={historical} bounds={bounds} historical
        data={breakOnMissing ? data : undefined} breakOnMissing={breakOnMissing} />}
      {trendSegments(points, breakOnMissing).map(segment => {
        const [first] = segment;
        if (segment.length === 1) return breakOnMissing && (first !== end || !showEndMarker) ?
          <circle key={first.index} className="asset-trend-isolated-point" cx={first.x} cy={first.y} r={3}
            fill="var(--surface)" stroke={ink} /> : null;
        return <Fragment key={first.index}>
          {dots && <Curve className="recharts-area-area" points={segment} baseLine={bounds.bottom} type={type}
            layout="horizontal" fill={`url(#${dots})`} stroke="none" />}
          <Curve className="recharts-line-curve" points={segment} type={type}
            layout="horizontal" fill="none" stroke={ink} strokeWidth={2}
            filter={glow ? `url(#${glow})` : undefined} strokeLinecap="round" strokeLinejoin="round" />
        </Fragment>;
      })}
      {end && showEndMarker && <circle aria-hidden="true" className="asset-trend-end-marker"
        cx={end.x} cy={end.y} r={5} fill="var(--surface)" stroke={ink} strokeWidth={2.4} />}
      {comparisons?.map(line => <ComparisonLine key={line.stroke} line={line} bounds={bounds} />)}
      {funded && aligned && (
        <FundingEventOverlay points={data} vertices={points} bounds={bounds} type={type} />
      )}
    </>
  );
});

export const TrendEffects = memo(function TrendEffects({ dotsId, glowId, bounds }: { dotsId: string; glowId?: string; bounds: TrendBounds }) {
  const { left, right, top, bottom } = bounds;
  return (
    <defs>
      <TrendDotPattern height={bottom - top} id={dotsId} top={top} />
      {glowId ? (
        <filter
          colorInterpolationFilters="sRGB"
          filterUnits="userSpaceOnUse"
          height={bottom - top + 48}
          id={glowId}
          width={right - left + 48}
          x={left - 24}
          y={top - 24}
        >
          <feGaussianBlur in="SourceGraphic" stdDeviation="6" />
          <feComponentTransfer result="wideGlow">
            <feFuncA slope="0.24" type="linear" />
          </feComponentTransfer>
          <feGaussianBlur in="SourceGraphic" result="nearGlow" stdDeviation="2" />
          <feComponentTransfer in="nearGlow" result="softGlow">
            <feFuncA slope="0.4" type="linear" />
          </feComponentTransfer>
          <feMerge>
            <feMergeNode in="wideGlow" />
            <feMergeNode in="softGlow" />
            <feMergeNode in="SourceGraphic" />
          </feMerge>
        </filter>
      ) : null}
    </defs>
  );
});
