import {
  createContext,
  useContext,
  useState,
  type ComponentProps,
  type PointerEvent,
  type ReactNode,
} from "react";
import {
  Tooltip,
  useActiveTooltipCoordinate,
  usePlotArea,
  type TooltipContentProps,
} from "recharts";

import { marketBenchmarkLabel, type MarketBenchmarkSymbol } from "@/domain/market-benchmark";
import { formatShanghaiFullDayLabel } from "@/ui/shanghai-date-time";
import { VibeStatusTag } from "@/ui/vibe/vibe-data-instrument";
import { VibeLiveCounter } from "@/ui/vibe/vibe-live-counter";

import {
  assetLabel,
  percentage,
  type AssetTrendChartPoint,
  type AssetTrendEvent,
  type BenchmarkChartDatum,
  type ChartDatum,
} from "./shared";

function formatTrendTooltipDay(day: string): string {
  // Keep number/CJK spacing explicit so later text spacing cannot change placement.
  return formatShanghaiFullDayLabel(day)
    .replace(/([年月日])/g, " $1 ")
    .trim();
}

const TREND_TOOLTIP_OFFSET = 10;

type TrendTooltipMarker = { label: string; tone?: "warning" };
type TrendTooltipRow = {
  tag: "span" | "strong" | "small";
  text: string;
  unit?: string;
  series?: "spx" | "ndx";
  tone?: "deposit" | "withdrawal";
  counter?: { value: string; prefix?: string; suffix?: string };
  marker?: TrendTooltipMarker;
};

type TrendTooltipSizer = Pick<TrendTooltipRow, "text" | "marker">;

export function trendTooltipSizing(points: TrendTooltipRow[][]): TrendTooltipSizer[][] {
  const rows: Map<string, TrendTooltipSizer>[] = [];
  for (const point of points) {
    point.forEach(({ text, unit, marker }, index) => {
      rows[index] ??= new Map();
      // Tabular digits share a width; keep only distinct text shapes for sizing.
      if (text) {
        const shape = `${text}${unit ? ` ${unit}` : ""}`.replace(/[0-9]/g, "0");
        rows[index].set(`${shape}\n${marker?.label ?? ""}`, { text: shape, marker });
      }
    });
  }
  return rows.map((row) => [...row.values()]);
}

const TrendPointerContext = createContext<number | null>(null);

export function TrendChartSurface({ children }: { children: ReactNode }) {
  const [pointerX, setPointerX] = useState<number | null>(null);

  function trackPointer(event: PointerEvent<HTMLDivElement>) {
    const bounds = event.currentTarget.getBoundingClientRect();
    if (bounds.width === 0) return;
    setPointerX(((event.clientX - bounds.left) * event.currentTarget.clientWidth) / bounds.width);
  }

  return (
    <div
      className="total-trend-chart-wrap"
      onKeyDownCapture={() => setPointerX(null)}
      onPointerDown={trackPointer}
      onPointerLeave={() => setPointerX(null)}
      onPointerMove={trackPointer}
    >
      <TrendPointerContext value={pointerX}>{children}</TrendPointerContext>
    </div>
  );
}

function TrendChartCursor() {
  const pointerX = useContext(TrendPointerContext);
  const coordinate = useActiveTooltipCoordinate();
  const plotArea = usePlotArea();
  if (!plotArea || !coordinate) return null;
  const x = Math.max(plotArea.x, Math.min(pointerX ?? coordinate.x, plotArea.x + plotArea.width));

  return (
    <line
      className="recharts-tooltip-cursor"
      pointerEvents="none"
      stroke="var(--line-2)"
      strokeWidth={1}
      x1={x}
      x2={x}
      y1={plotArea.y}
      y2={plotArea.y + plotArea.height}
    />
  );
}

export function TrendChartTooltip(props: ComponentProps<typeof Tooltip>) {
  return (
    <Tooltip
      {...props}
      cursor={<TrendChartCursor />}
      filterNull={false}
      offset={TREND_TOOLTIP_OFFSET}
      isAnimationActive="auto"
      animationDuration={250}
      animationEasing="ease-out"
    />
  );
}

function hasTrendRecord(point: AssetTrendChartPoint): boolean {
  return point.observed || point.manualRecordDay === point.day;
}

export function TrendTooltipSurface({ rows, sizing }: {
  rows: TrendTooltipRow[];
  sizing: TrendTooltipSizer[][];
}) {
  return (
    <div className="asset-trend-tooltip">
      {rows.map(({ tag: Tag, text, unit, series, tone, counter, marker }, index) => {
        const content = counter ? (
          <>
            {counter.prefix}
            <VibeLiveCounter animate={false} value={counter.value} />
            {counter.suffix}
          </>
        ) : (
          text
        );
        return sizing[index]?.length ? (
          <div className="asset-trend-tooltip-row" key={index}>
            {sizing[index].map(({ text: shape, marker: sizedMarker }) => (
              <div
                aria-hidden="true"
                className="asset-trend-tooltip-line asset-trend-tooltip-sizer"
                key={`${shape}\n${sizedMarker?.label ?? ""}`}
              >
                <Tag>{shape}</Tag>
                {sizedMarker ? (
                  <VibeStatusTag tone={sizedMarker.tone}>{sizedMarker.label}</VibeStatusTag>
                ) : null}
              </div>
            ))}
            <div className="asset-trend-tooltip-line">
              <Tag
                className={
                  [
                    unit ? "asset-trend-tooltip-amount" : null,
                    series ? `asset-trend-tooltip-series--${series}` : null,
                    tone ? `asset-trend-tooltip-event--${tone}` : null,
                  ]
                    .filter(Boolean)
                    .join(" ") || undefined
                }
              >
                {unit ? (
                  <>
                    <span>{content}</span> <span>{unit}</span>
                  </>
                ) : (
                  content
                )}
              </Tag>
              {marker ? <VibeStatusTag tone={marker.tone}>{marker.label}</VibeStatusTag> : null}
            </div>
          </div>
        ) : null;
      })}
    </div>
  );
}

function trendAmountMarker(point: AssetTrendChartPoint): TrendTooltipMarker | undefined {
  const reference = point.amount === null ? point.tooltipReference : undefined;
  if (point.amount === null && !reference) return undefined;
  if (reference?.day) return { label: `上次 ${reference.day}` };
  const status = reference?.status ?? point.status;
  if (status === "incomplete") return { label: "部分估值", tone: "warning" };
  if (status === "expired") return { label: "沿用数据", tone: "warning" };
  if (reference) return { label: "当前估值" };
  if (point.manualRecordDay && point.manualRecordDay !== point.day) {
    return { label: "沿用手工记录" };
  }
  return undefined;
}

function unavailableTrendLabel(
  point: AssetTrendChartPoint,
  currentDay: string,
  isReturn: boolean,
): string {
  if (point.day === currentDay) return isReturn ? "今日暂无收益率" : "暂无可用估值";
  if (!hasTrendRecord(point) && !point.events?.length) return "暂无记录";
  return isReturn ? "暂无收益率" : "暂无资产估值";
}

export function trendTooltipRows(
  point: ChartDatum,
  {
    currency,
    currentDay,
    formatAmount,
    isSensitiveHidden,
    showCurrency,
  }: {
    currency: string;
    currentDay: string;
    formatAmount(value: string): string;
    isSensitiveHidden: boolean;
    showCurrency: boolean;
  },
): TrendTooltipRow[] {
  const inferred = point.inferred === true;
  const primaryAmount = point.amount ?? point.tooltipReference?.amount ?? null;
  const amount = inferred ? primaryAmount : (primaryAmount ?? point.historicalAmount);
  const showingHistorical = !inferred && primaryAmount === null && amount !== null;
  const formattedAmount =
    amount === null ? null : isSensitiveHidden ? "••••••" : formatAmount(amount);
  const prefix = inferred ? "推算 " : showingHistorical ? `${point.historicalLabel} ` : undefined;
  const quality = inferred ? "按累计资金推算" : showingHistorical ? "早期记录" : "";
  const marker = inferred || showingHistorical ? undefined : trendAmountMarker(point);

  return [
    { tag: "span", text: formatTrendTooltipDay(point.day), marker },
    {
      tag: "strong",
      text: formattedAmount === null
        ? unavailableTrendLabel(point, currentDay, currency === "%")
        : `${prefix ?? ""}${formattedAmount}`,
      counter: formattedAmount === null || isSensitiveHidden ? undefined : { value: formattedAmount, prefix },
      unit: showCurrency && formattedAmount !== null ? currency : undefined,
    },
    { tag: "small", text: quality },
    ...fundingEventRows(point.events, formatAmount, isSensitiveHidden),
  ];
}

function fundingEventRows(
  events: AssetTrendEvent[] | undefined,
  formatAmount: (value: string) => string,
  isSensitiveHidden: boolean,
): TrendTooltipRow[] {
  return (events ?? []).flatMap((event) => {
    const original = event.originalAmount ?? event;
    const sign =
      isSensitiveHidden || event.kind === "opening" ? "" : event.kind === "deposit" ? "+" : "-";
    const tone = isSensitiveHidden || event.kind === "opening" ? undefined : event.kind;
    const rows: TrendTooltipRow[] = [
      {
        tag: "small",
        text: `${event.kind === "opening" ? "期初本金" : event.kind === "deposit" ? "入金" : "出金"} ${sign}${isSensitiveHidden ? "••••••" : formatAmount(original.amount)}`,
        unit: original.currency,
        tone,
      },
    ];
    if (event.originalAmount)
      rows.push({
        tag: "small",
        text: `折合 ${sign}${isSensitiveHidden ? "••••••" : formatAmount(event.amount)}`,
        unit: event.currency,
        tone,
      });
    return rows;
  });
}
function benchmarkTooltipReturnRow(
  label: string,
  value: number | null,
  isSensitiveHidden: boolean,
  { series, unavailable = "暂无对比值" }: { series?: "spx" | "ndx"; unavailable?: string } = {},
): TrendTooltipRow {
  const formattedValue =
    value === null ? null : isSensitiveHidden ? "••••••" : percentage(value, true).slice(0, -1);
  const prefix = `${label} `;
  return {
    tag: "strong",
    text: `${prefix}${formattedValue === null ? unavailable : `${formattedValue}${isSensitiveHidden ? "" : "%"}`}`,
    series,
    counter:
      formattedValue === null || isSensitiveHidden
        ? undefined
        : { value: formattedValue, prefix, suffix: "%" },
  };
}

export function benchmarkTooltipRows(
  point: BenchmarkChartDatum,
  {
    assetScopeLabel,
    currency,
    currentDay,
    enabledSymbols,
    formatAmount,
    isSensitiveHidden,
    returnComparison,
  }: {
    assetScopeLabel: string;
    currency: string;
    currentDay: string;
    enabledSymbols: MarketBenchmarkSymbol[];
    formatAmount(value: string): string;
    isSensitiveHidden: boolean;
    returnComparison?: boolean;
  },
): TrendTooltipRow[] {
  const hasRecord = hasTrendRecord(point);
  const amount = point.amount ?? point.tooltipReference?.amount ?? null;
  const assetsLabel = returnComparison ? `${assetScopeLabel}收益率` : assetLabel(assetScopeLabel);
  const unavailable = !returnComparison && amount !== null
    ? "暂无对比值"
    : unavailableTrendLabel(point, currentDay, returnComparison === true);

  const rows: TrendTooltipRow[] = [
    {
      tag: "span", text: formatTrendTooltipDay(point.day),
      marker: returnComparison || point.inferred ? undefined : trendAmountMarker(point),
    },
    benchmarkTooltipReturnRow(
      `我的${assetsLabel}`, hasRecord ? point.assets : null, isSensitiveHidden, { unavailable },
    ),
  ];
  if (!returnComparison) {
    const formattedAmount = amount === null ? null : isSensitiveHidden ? "••••••" : formatAmount(amount);
    rows.push({
      tag: "small",
      text: formattedAmount ?? "",
      unit: formattedAmount === null ? undefined : currency,
      counter:
        formattedAmount === null || isSensitiveHidden ? undefined : { value: formattedAmount },
    });
  }
  for (const symbol of enabledSymbols)
    rows.push(
      benchmarkTooltipReturnRow(
        marketBenchmarkLabel(symbol),
        point[symbol],
        isSensitiveHidden,
        { series: symbol === ".SPX.US" ? "spx" : "ndx" },
      ),
    );
  rows.push(...fundingEventRows(point.events, formatAmount, isSensitiveHidden));
  return rows;
}

export function TrendTooltip<Point>({
  active,
  payload,
  rowsForPoint,
  sizing,
}: TooltipContentProps & {
  rowsForPoint(point: Point): TrendTooltipRow[];
  sizing: TrendTooltipSizer[][];
}) {
  const point = payload?.[0]?.payload as Point | undefined;
  if (!active || point === undefined) return null;
  return <TrendTooltipSurface rows={rowsForPoint(point)} sizing={sizing} />;
}
