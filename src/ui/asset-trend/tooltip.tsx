import { useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { TrendBounds } from "./layout";

import { marketBenchmarkLabel } from "@/domain/market-benchmark";
import { formatShanghaiFullDayLabel } from "@/ui/shanghai-date-time";
import { VibeStatusTag } from "@/ui/vibe/vibe-data-instrument";
import { VibeLiveCounter } from "@/ui/vibe/vibe-live-counter";

import {
  benchmarkAssetLabel,
  percentage,
  type AssetTrendBenchmark,
  type AssetTrendChartPoint,
  type AssetTrendChartProps,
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

function trendTooltipSizing(points: TrendTooltipRow[][]): TrendTooltipSizer[][] {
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

function ActiveTrendTooltip<Point>({ data, point, rowsForPoint, detail }: {
  detail?: ReactNode;
  data: Point[];
  point: Point;
  rowsForPoint: (point: Point) => TrendTooltipRow[];
}) {
  // 首次显示时再计算等宽占位，移动光标期间沿用同一批数据的尺寸。
  const sizing = useMemo(() => trendTooltipSizing(data.map(rowsForPoint)), [data, rowsForPoint]);
  return <TrendTooltipSurface rows={rowsForPoint(point)} sizing={sizing} detail={detail} />;
}

export function renderTrendTooltip<Point>(
  data: Point[],
  rowsForPoint: (point: Point) => TrendTooltipRow[],
) {
  return (index: number, detail?: ReactNode) => (
    <ActiveTrendTooltip data={data} point={data[index]} rowsForPoint={rowsForPoint} detail={detail} />
  );
}

function tooltipOffset(at: number, size: number, min: number, max: number) {
  const forward = at + TREND_TOOLTIP_OFFSET;
  return Math.max(min, forward + size <= max ? forward : at - size - TREND_TOOLTIP_OFFSET);
}

export function TrendTooltip({ children, bounds, x, y, detailKey }: {
  detailKey?: string;
  children: ReactNode;
  bounds: TrendBounds;
  x: number;
  y: number;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ width: 0, height: 0 });
  useLayoutEffect(() => {
    const element = ref.current!;
    const measure = () => {
      const { width, height } = element.getBoundingClientRect();
      setSize(last => width === last.width && height === last.height ? last : { width, height });
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  useLayoutEffect(() => {
    if (detailKey) ref.current!.scrollTop = 0;
  }, [detailKey]);
  const hasDetail = !!detailKey;
  useLayoutEffect(() => {
    if (!hasDetail) return;
    const tip = ref.current!;
    const chart = tip.parentElement!;
    // 鼠标移动继续穿透提示框。长列表可直接在图上滚动，触屏纵向滑动时保留当前日期。
    function scroll(event: WheelEvent | KeyboardEvent) {
      if (event.ctrlKey || event.metaKey || event.altKey) return;
      const delta = "deltaY" in event ? event.deltaY :
        event.key === "PageDown" ? tip.clientHeight : event.key === "PageUp" ? -tip.clientHeight : 0;
      if (!delta || tip.scrollHeight <= tip.clientHeight) return;
      const start = tip.scrollTop;
      tip.scrollTop += delta;
      if (tip.scrollTop !== start) event.preventDefault();
    }
    function reveal(event: PointerEvent) {
      if (event.pointerType === "touch" && !tip.contains(event.target as Node)) {
        // 先让图表按原坐标完成点选或拖选，再把明细移到视口内。
        requestAnimationFrame(() => tip.scrollIntoView({ block: "nearest", behavior: "instant" }));
      }
    }
    chart.addEventListener("pointerup", reveal);
    chart.addEventListener("wheel", scroll, { passive: false });
    chart.addEventListener("keydown", scroll);
    return () => {
      chart.removeEventListener("pointerup", reveal);
      chart.removeEventListener("wheel", scroll);
      chart.removeEventListener("keydown", scroll);
    };
  }, [hasDetail]);
  const minLeft = detailKey ? Math.min(bounds.left, Math.max(0, bounds.right - size.width)) : bounds.left;
  const left = tooltipOffset(x, size.width, minLeft, bounds.right);
  const top = tooltipOffset(y, size.height, bounds.top, bounds.bottom);
  return <div ref={ref} className="asset-trend-tooltip-anchor" role="status"
    onMouseDown={event => event.preventDefault()}
    onPointerDown={event => event.stopPropagation()}
    onPointerMove={event => event.stopPropagation()}
    onPointerUp={event => event.stopPropagation()}
    onPointerCancel={event => event.stopPropagation()}
    onDoubleClick={event => event.stopPropagation()}
    style={{ transform: `var(--trend-placement, translate(${left}px, ${top}px))`, visibility: size.width ? "visible" : "hidden" }}>
    {children}
  </div>;
}

function hasTrendRecord(point: AssetTrendChartPoint): boolean {
  return point.observed || point.manualRecordDay === point.day;
}

export function TrendTooltipSurface({ rows, sizing = trendTooltipSizing([rows]), detail }: {
  detail?: ReactNode;
  rows: TrendTooltipRow[];
  sizing?: TrendTooltipSizer[][];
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
      {detail}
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
  if (point.unavailableLabel) return point.unavailableLabel;
  if (point.day === currentDay) return isReturn ? "今日暂无收益率" : "暂无可用估值";
  if (!hasTrendRecord(point) && !point.events?.length) return "暂无记录";
  return isReturn ? "暂无收益率" : "暂无资产估值";
}

type TooltipOptions = Pick<
  AssetTrendChartProps,
  "currency" | "currentDay" | "formatAmount" | "isSensitiveHidden" | "showCurrency"
>;

export function trendTooltipRows(
  point: ChartDatum,
  { currency, currentDay, formatAmount, isSensitiveHidden = false, showCurrency = true }: TooltipOptions,
): TrendTooltipRow[] {
  const inferred = point.inferred === true;
  const primaryAmount = point.amount ?? point.tooltipReference?.amount ?? null;
  const amount = inferred ? primaryAmount : (primaryAmount ?? point.historicalAmount);
  const showingHistorical = !inferred && primaryAmount === null && amount !== null;
  const formattedAmount =
    amount === null ? null : isSensitiveHidden ? "••••••" : formatAmount(amount);
  const prefix = inferred ? "推算 " : showingHistorical ? `${point.historicalLabel} ` : undefined;
  const quality = point.historyLabel ?? (inferred ? "按累计资金推算" : showingHistorical ? "早期记录" : "");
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

export function FundingEventReadout({ events, formatAmount, masked }: {
  events: AssetTrendEvent[];
  formatAmount(value: string): string;
  masked: boolean;
}) {
  return <TrendTooltipSurface rows={fundingEventRows(events, formatAmount, masked)} />;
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
  { currency, currentDay, formatAmount, isSensitiveHidden = false }: TooltipOptions,
  benchmark: AssetTrendBenchmark,
): TrendTooltipRow[] {
  const { enabledSymbols, returnComparison } = benchmark;
  const hasRecord = hasTrendRecord(point);
  const amount = point.amount ?? point.tooltipReference?.amount ?? null;
  const assetsLabel = benchmarkAssetLabel(benchmark);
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
  for (const symbol of enabledSymbols) {
    const carried = benchmark.comparison?.carriedFrom?.[symbol];
    rows.push(
      benchmarkTooltipReturnRow(
        marketBenchmarkLabel(symbol),
        carried ? null : point[symbol],
        isSensitiveHidden,
        { series: symbol === ".SPX.US" ? "spx" : "ndx", unavailable: carried && `沿用 ${carried} 收盘` },
      ),
    );
  }
  rows.push(...fundingEventRows(point.events, formatAmount, isSensitiveHidden));
  return rows;
}
