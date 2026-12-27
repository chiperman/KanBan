import { trendValues, type AssetTrendChartProps, type ChartDatum } from "./shared";
import { renderTrendTooltip, TrendTooltipSurface, trendTooltipRows } from "./tooltip";

export function valuePlot(props: AssetTrendChartProps) {
  const { data, scale } = trendValues(props);
  const tooltipRows = (point: ChartDatum) => trendTooltipRows(point, props);
  if (!scale) {
    const reference = data.find(point => point.tooltipReference !== undefined);
    return {
      empty: reference ? (
        <TrendTooltipSurface rows={tooltipRows(reference)} />
      ) : (
        <p className="trend-empty">{props.emptyMessage ?? "无可用趋势"}</p>
      ),
    };
  }

  return {
    dataKey: "value" as const,
    data,
    ariaLabel: props.ariaLabel,
    ...scale,
    tooltip: renderTrendTooltip(data, tooltipRows),
    values: data.map(point => point.value),
    historical: data.some(point => point.historicalValue !== null) ? {
      values: data.map(point => point.historicalValue),
      stroke: "var(--secondary)",
      strokeDasharray: "5 4",
      type: props.lineType,
    } : null,
  };
}
