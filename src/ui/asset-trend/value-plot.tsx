import {
  Area,
  CartesianGrid,
  ComposedChart,
  ReferenceDot,
  ReferenceLine,
  ResponsiveContainer,
} from "recharts";

import { FundingEventLegend, FundingEventOverlay } from "./funding-events";
import { CurveLine, matchTrendPointsByDay, TrendEffects, TrendExtentLabels } from "./plot-parts";
import type { ChartDatum, ResolvedChartProps } from "./shared";
import {
  TREND_CHART_ANIMATION_DURATION,
  TREND_CHART_AXIS_INSET,
  TREND_CHART_COUNTER_AXIS_INSET,
} from "./shared";
import {
  TrendChartSurface,
  TrendChartTooltip,
  TrendTooltip,
  TrendTooltipSurface,
  trendTooltipRows,
  trendTooltipSizing,
} from "./tooltip";
import { TrendValueAxis } from "./value-axis";

import type { PlotFrameProps } from "./shared";

export function renderValuePlot({
  animateCurrencyChange,
  ariaLabel,
  currency,
  currentDay,
  formatAmount,
  isSensitiveHidden,
  historicalSeries,
  emptyMessage,
  points,
  showCurrency,
  showDotFill,
  lineType,
  variant,
  chartHeight,
  dateAxis,
  benchmarkLegend,
  dotFillId,
  glowId,
  minimalPlot,
}: Omit<ResolvedChartProps, "formatDay" | "plotPresentation" | "dateAxisPresentation"> &
  PlotFrameProps & { minimalPlot: boolean }) {
  const historicalByDay = new Map(
    historicalSeries?.points.map((point) => [point.day, point]) ?? [],
  );
  const data: ChartDatum[] = points.map((point) => {
    const historicalPoint = historicalByDay.get(point.day);
    return {
      ...point,
      historicalAmount: historicalPoint?.amount ?? null,
      historicalLabel:
        historicalPoint?.amount === null || historicalPoint === undefined
          ? null
          : (historicalSeries?.label ?? null),
      historicalValue:
        historicalPoint?.amount === null || historicalPoint === undefined
          ? null
          : Number(historicalPoint.amount),
      value: point.amount === null ? null : Number(point.amount),
    };
  });
  const historicalObserved = data.filter((point) => point.historicalValue !== null).length;
  const today = data.at(-1);
  const amounts = data.flatMap((point) => [
    ...(point.amount === null ? [] : [point.amount]),
    ...(point.historicalAmount === null ? [] : [point.historicalAmount]),
  ]);
  const values = amounts.map(Number);
  const tooltipRows = (point: ChartDatum) =>
    trendTooltipRows(point, { currency, currentDay, formatAmount, isSensitiveHidden, showCurrency });
  if (values.length === 0) {
    const reference = data.find((point) => point.tooltipReference !== undefined);
    const rows = reference ? tooltipRows(reference) : null;
    return (
      <div className={`asset-trend-comparison asset-trend-comparison--${variant}`}>
        {rows ? (
          <TrendTooltipSurface rows={rows} sizing={trendTooltipSizing([rows])} />
        ) : (
          <p className="trend-empty">{emptyMessage}</p>
        )}
      </div>
    );
  }

  const minimum = Math.min(...values);
  const maximum = Math.max(...values);
  const padding =
    maximum === minimum ? Math.max(Math.abs(maximum) * 0.1, 1) : (maximum - minimum) * 0.08;
  const axisMinimum = minimum >= 0 ? Math.max(0, minimum - padding) : minimum - padding;
  const axisMaximum = maximum + padding;
  const axisValue = (value: number) =>
    currency === "%" ? `${formatAmount(String(value))}%` : formatAmount(String(value));
  const lastValueIndex = data.reduce(
    (lastIndex, point, index) => (point.value === null ? lastIndex : index),
    -1,
  );
  const showEndMarker = lastValueIndex >= 0 && (minimalPlot || !data[lastValueIndex].events?.length);
  const markerFollowsCurve = animateCurrencyChange && showEndMarker && data.length > 1;
  const animatedCurrency = animateCurrencyChange && !minimalPlot ? currency : undefined;
  const axisInset = animatedCurrency ? TREND_CHART_COUNTER_AXIS_INSET : TREND_CHART_AXIS_INSET;
  const tooltipSizing = trendTooltipSizing(data.map(tooltipRows));

  return (
    <div className={`asset-trend-comparison asset-trend-comparison--${variant}`}>
      {benchmarkLegend}
      <TrendChartSurface>
        <ResponsiveContainer
          width="100%"
          height={chartHeight ?? (variant === "source" ? 168 : 300)}
        >
          <ComposedChart
            accessibilityLayer
            aria-label={ariaLabel}
            data={data}
            margin={{
              top: minimalPlot ? 32 : 12,
              right: minimalPlot ? 8 : variant === "source" ? 12 : 20,
              bottom: minimalPlot ? 32 : 6,
              left: minimalPlot ? 0 : axisInset,
            }}
            role="img"
          >
            <TrendEffects dotsId={dotFillId} glowId={glowId} />
            {minimalPlot || animateCurrencyChange ? null : (
              <CartesianGrid horizontal vertical={false} stroke="var(--line)" strokeDasharray="0" />
            )}
            {dateAxis}
            <TrendValueAxis
              animatedCurrency={animatedCurrency}
              domain={[axisMinimum, axisMaximum]}
              formatValue={axisValue}
              hide={minimalPlot}
              isSensitiveHidden={isSensitiveHidden}
            />
            <TrendChartTooltip
              content={(props) => (
                <TrendTooltip {...props} rowsForPoint={tooltipRows} sizing={tooltipSizing} />
              )}
            />
            {!minimalPlot && today?.amount != null ? (
              <ReferenceLine stroke="var(--secondary)" strokeWidth={1} x={today.day} />
            ) : null}
            {historicalObserved > 0 ? (
              <CurveLine
                dot={historicalObserved === 1}
                dataKey="historicalValue"
                matchByDay={animateCurrencyChange}
                name={historicalSeries?.label}
                stroke="var(--secondary)"
                strokeDasharray="5 4"
                type={lineType}
              />
            ) : null}
            {showDotFill ? (
              <Area
                activeDot={false}
                baseValue={axisMinimum}
                connectNulls
                dataKey="value"
                dot={false}
                fill={`url(#${dotFillId})`}
                fillOpacity={1}
                animationDuration={TREND_CHART_ANIMATION_DURATION}
                animationEasing="ease-out"
                animationMatchBy={animateCurrencyChange ? matchTrendPointsByDay : undefined}
                isAnimationActive="auto"
                stroke="none"
                type={lineType}
              />
            ) : null}
            <CurveLine
              activeDot
              dataKey="value"
              filter={glowId ? `url(#${glowId})` : undefined}
              matchByDay={animateCurrencyChange}
              showEndMarker={markerFollowsCurve}
              stroke="var(--display)"
              strokeWidth={minimalPlot ? 3 : 2.4}
              type={lineType}
            />
            {minimalPlot ? (
              <TrendExtentLabels
                isSensitiveHidden={isSensitiveHidden}
                maximum={formatAmount(amounts[values.indexOf(maximum)])}
                minimum={formatAmount(amounts[values.indexOf(minimum)])}
              />
            ) : null}
            {showEndMarker && !markerFollowsCurve ? (
              <ReferenceDot
                fill="var(--surface)"
                r={5}
                stroke="var(--display)"
                strokeWidth={2.4}
                x={data[lastValueIndex].day}
                y={data[lastValueIndex].value!}
              />
            ) : null}
            {!minimalPlot && data.some((point) => point.events?.length) ? (
              <FundingEventOverlay points={data} dataKey="value" type={lineType} />
            ) : null}
          </ComposedChart>
        </ResponsiveContainer>
      </TrendChartSurface>
      {!minimalPlot ? <FundingEventLegend points={data} /> : null}
    </div>
  );
}
