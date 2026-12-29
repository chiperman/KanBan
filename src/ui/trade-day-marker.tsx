import type { LongbridgeTradeDaySummary } from "@/domain/longbridge-trades";

export function tradeDayMarkerLabel(summary: LongbridgeTradeDaySummary) {
  const labels: string[] = [];
  if (summary.buyCount > 0) labels.push("B");
  if (summary.sellCount > 0) labels.push("S");
  return labels.length > 0 ? labels.join("/") : "?";
}

export function TradeDayMarker({ summary, x, y }: {
  summary: LongbridgeTradeDaySummary;
  x: number;
  y: number;
}) {
  const label = tradeDayMarkerLabel(summary);
  const width = label.length === 1 ? 18 : 30;
  return <g aria-hidden="true" className="trade-day-marker" pointerEvents="none">
    <rect height="16" rx="4" width={width} x={x - width / 2} y={y - 8} />
    <text className="trade-day-marker__label" dominantBaseline="central" textAnchor="middle" x={x} y={y}>{label}</text>
  </g>;
}

export function TradeDayLegend({ className }: { className?: string }) {
  return <div
    aria-label="成交日标记：B 表示买入，S 表示卖出，点选可查看当日成交"
    className={className ? `trade-day-legend ${className}` : "trade-day-legend"}
    role="group"
  >
    <span className="trade-day-legend__title">成交日</span>
    <span className="trade-day-legend__item"><span className="trade-day-marker__key">B</span>买入</span>
    <span className="trade-day-legend__item"><span className="trade-day-marker__key">S</span>卖出</span>
  </div>;
}
