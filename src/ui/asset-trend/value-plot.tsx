import { ReferenceLine } from "recharts";

import { CurveLine, TrendExtentLabels } from "./plot-parts";
import { trendDomain, type AssetTrendChartProps, type ChartDatum } from "./shared";
import { renderTrendTooltip, TrendTooltipSurface, trendTooltipRows } from "./tooltip";

export function valuePlot(props: AssetTrendChartProps) {
  const {
    ariaLabel,
    currency,
    emptyMessage = "无可用趋势",
    formatAmount,
    historicalSeries,
    points,
    plotPresentation,
  } = props;
  const minimal = plotPresentation === "minimal";
  const historicalByDay = new Map(
    historicalSeries?.points.map((point) => [point.day, point.amount]),
  );
  const data: ChartDatum[] = points.map((point) => {
    const historicalAmount = historicalByDay.get(point.day) ?? null;
    return {
      ...point,
      historicalAmount,
      historicalLabel: historicalAmount === null ? null : (historicalSeries?.label ?? null),
      historicalValue: historicalAmount === null ? null : Number(historicalAmount),
      value: point.amount === null ? null : Number(point.amount),
    };
  });
  const amounts = data.flatMap((point) => [
    ...(point.amount === null ? [] : [point.amount]),
    ...(point.historicalAmount === null ? [] : [point.historicalAmount]),
  ]);
  const tooltipRows = (point: ChartDatum) => trendTooltipRows(point, props);
  if (amounts.length === 0) {
    const reference = data.find((point) => point.tooltipReference !== undefined);
    return {
      empty: reference ? (
        <TrendTooltipSurface rows={tooltipRows(reference)} />
      ) : (
        <p className="trend-empty">{emptyMessage}</p>
      ),
    };
  }

  const values = amounts.map(Number);
  const minimum = Math.min(...values);
  const maximum = Math.max(...values);
  const today = data.at(-1);
  const historicalObserved = data.filter((point) => point.historicalValue !== null).length;
  const last = data.findLast((point) => point.value !== null);
  return {
    dataKey: "value" as const,
    data,
    minimal,
    ariaLabel,
    domain: trendDomain(minimum, maximum, 1),
    formatValue: (value: number) =>
      currency === "%" ? `${formatAmount(String(value))}%` : formatAmount(String(value)),
    tooltip: renderTrendTooltip(data, tooltipRows),
    end: last && { day: last.day, value: last.value!, events: last.events },
    referenceLine: !minimal && today?.amount != null ? (
      <ReferenceLine stroke="var(--secondary)" strokeWidth={1} x={today.day} />
    ) : null,
    historicalLine: historicalObserved > 0 ? (
      <CurveLine
        dot={historicalObserved === 1}
        dataKey="historicalValue"
        matchByDay={props.animateCurrencyChange}
        name={historicalSeries?.label}
        stroke="var(--secondary)"
        strokeDasharray="5 4"
        type={props.lineType}
      />
    ) : null,
    extentLabels: minimal ? (
      <TrendExtentLabels
        isSensitiveHidden={props.isSensitiveHidden ?? false}
        maximum={formatAmount(amounts[values.indexOf(maximum)])}
        minimum={formatAmount(amounts[values.indexOf(minimum)])}
      />
    ) : null,
  };
}
