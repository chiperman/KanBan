import { Line, LineDrawShape, matchByDataKey, usePlotArea, type LineDrawShapeProps } from "recharts";

import { TrendDotPattern } from "@/ui/trend-dot-pattern";

import { TREND_CHART_ANIMATION_DURATION } from "./shared";

export const matchTrendPointsByDay = matchByDataKey("day");

type CurveLineProps = {
  dataKey: string;
  stroke: string;
  type?: "linear" | "monotone" | "stepAfter";
  activeDot?: boolean;
  connectNulls?: boolean;
  dot?: boolean;
  filter?: string;
  strokeDasharray?: string;
  strokeWidth?: number;
  name?: string;
  matchByDay?: boolean;
  showEndMarker?: boolean;
};

function LineWithEndMarker(props: LineDrawShapeProps) {
  const end = props.points?.findLast(({ x, y }) => x != null && y != null);
  return (
    <>
      <LineDrawShape {...props} />
      {end && !(props.isEntrance && props.isAnimating) ? (
        <circle
          aria-hidden="true"
          className="asset-trend-end-marker"
          cx={end.x!}
          cy={end.y!}
          fill="var(--surface)"
          pointerEvents="none"
          r={5}
          stroke={props.stroke}
          strokeWidth={2.4}
        />
      ) : null}
    </>
  );
}

export function CurveLine({
  dataKey,
  stroke,
  type = "monotone",
  activeDot = false,
  connectNulls = true,
  dot = false,
  filter,
  strokeDasharray,
  strokeWidth = 2.4,
  name,
  matchByDay = false,
  showEndMarker = false,
}: CurveLineProps) {
  return (
    <Line
      activeDot={
        activeDot
          ? {
              r: 5,
              fill: "var(--surface)",
              stroke,
              strokeWidth: 2.5,
            }
          : false
      }
      connectNulls={connectNulls}
      dataKey={dataKey}
      dot={dot}
      filter={filter}
      animationDuration={TREND_CHART_ANIMATION_DURATION}
      animationEasing="ease-out"
      animationMatchBy={matchByDay ? matchTrendPointsByDay : undefined}
      isAnimationActive="auto"
      name={name}
      shape={showEndMarker ? LineWithEndMarker : undefined}
      stroke={stroke}
      strokeDasharray={strokeDasharray}
      strokeLinecap="round"
      strokeLinejoin="round"
      strokeWidth={strokeWidth}
      type={type}
    />
  );
}

export function TrendEffects({ dotsId, glowId }: { dotsId: string; glowId?: string }) {
  const plotArea = usePlotArea();
  return (
    <defs>
      {plotArea ? <TrendDotPattern height={plotArea.height} id={dotsId} top={plotArea.y} /> : null}
      {plotArea && glowId ? (
        <filter
          colorInterpolationFilters="sRGB"
          filterUnits="userSpaceOnUse"
          height={plotArea.height + 48}
          id={glowId}
          width={plotArea.width + 48}
          x={plotArea.x - 24}
          y={plotArea.y - 24}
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
}

export function TrendExtentLabels({
  minimum,
  maximum,
  isSensitiveHidden,
}: {
  minimum: string;
  maximum: string;
  isSensitiveHidden: boolean;
}) {
  const plotArea = usePlotArea();
  if (!plotArea) return null;
  return (
    <g
      className="asset-trend-extent-labels"
      fill="var(--secondary)"
      fontFamily="var(--f-mono)"
      fontSize={12}
      fontWeight={500}
    >
      <text x={plotArea.x} y={plotArea.y - 12}>
        {isSensitiveHidden ? "••••••" : maximum}
      </text>
      {minimum !== maximum ? (
        <text x={plotArea.x} y={plotArea.y + plotArea.height + 20}>
          {isSensitiveHidden ? "••••••" : minimum}
        </text>
      ) : null}
    </g>
  );
}
