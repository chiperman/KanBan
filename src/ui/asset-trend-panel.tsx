"use client";

import { Popover, PopoverContent, PopoverTrigger } from "@ui-sdk/react/popover";
import dynamic from "next/dynamic";
import { useId, useState, type ReactNode } from "react";
import {
  trendRangeBounds,
  type InvestmentPerformanceCustomRange,
  type InvestmentPerformanceIntervalPreset,
} from "@/domain/investment-performance-trend";
import type { AssetTrendChartProps } from "@/ui/asset-trend/shared";
import { dateSpan } from "./asset-trend/selection";
import { VibeButton, VibeButtonSurface } from "@/ui/vibe/vibe-button";
import { VibeSegmentedControl } from "@/ui/vibe/vibe-segmented-control";
import { AssetTrendChart } from "./asset-trend-chart";
import { VibeDialog } from "@/ui/vibe/vibe-dialog";
import { VibeIcon } from "@/ui/vibe/vibe-icon";
import { useTrendAppearance } from "@/ui/workbench-display-preferences";

const TrendDateDialog = dynamic(() => import("./asset-trend/date-dialog").then(module => module.TrendDateDialog), { ssr: false });

const RANGE_OPTIONS = [
  { value: "7d", label: "1周" },
  { value: "1m", label: "1月" },
  { value: "all", label: "全部" },
] as const;

export type AssetTrendRangeSelection = {
  preset: InvestmentPerformanceIntervalPreset;
  customRange: InvestmentPerformanceCustomRange | null;
  onChange(
    preset: InvestmentPerformanceIntervalPreset,
    customRange: InvestmentPerformanceCustomRange | null,
  ): void;
};

export type AssetTrendRange = AssetTrendRangeSelection & {
  currentDay: string;
  firstDay?: string;
  pending?: boolean;
  annual?: { year?: string; years: string[]; onYear(year: string): void };
};

export function useAssetTrendRange(initialSelection?: Pick<AssetTrendRangeSelection, "preset" | "customRange">): AssetTrendRangeSelection {
  const [selection, setSelection] = useState<{
    preset: InvestmentPerformanceIntervalPreset;
    customRange: InvestmentPerformanceCustomRange | null;
  }>(initialSelection ?? { preset: "1m", customRange: null });
  return {
    ...selection,
    onChange: (preset, customRange) => setSelection({ preset, customRange }),
  };
}

export function AssetTrendPanel({
  range,
  metricControls,
  hideRange,
  children,
  title,
  selectionNotice,
  selectionSummary,
  expandedDetails,
  animateOnAppear,
  chartStatus,
  ...chart
}: Omit<AssetTrendChartProps, "currentDay" | "showDotFill"> & {
  range: AssetTrendRange;
  metricControls?: ReactNode;
  hideRange?: boolean;
  children?: ReactNode;
  title?: string;
  selectionNotice?: string;
  selectionSummary?: ReactNode;
  expandedDetails?: ReactNode;
  animateOnAppear?: boolean;
  chartStatus?: ReactNode;
}) {
  const appearance = useTrendAppearance(chart.lineType);
  const [expanded, setExpanded] = useState(false);
  // 面板比走势图活得久。筛选到空数据、展开或切换收益指标后仍记得已显示的走势。
  const [shown, setShown] = useState<ReadonlySet<"percent" | "amount">>(() => new Set());
  const metric = chart.currency === "%" ? "percent" : "amount";
  const id = useId();
  function draw(large: boolean) {
    const props: AssetTrendChartProps = {
      ...chart,
      ...appearance,
      currentDay: range.currentDay,
      chartHeight: large ? Math.max(260, Math.min(600, window.innerHeight - 300)) : chart.chartHeight,
      onToggleExpand: () => setExpanded(!large),
      onSelectRange: range.pending ? undefined : (startDay, endDay) => {
        if (chart.onSelectRange) chart.onSelectRange(startDay, endDay);
        else range.onChange("custom", { startDay, endDay });
      },
    };
    return <AssetTrendChart key={metric} {...props} reserveSpace={animateOnAppear} status={chartStatus}
      onFirstPlot={animateOnAppear && !large && !range.pending && !shown.has(metric)
        ? () => setShown(previous => previous.has(metric) ? previous : new Set(previous).add(metric))
        : undefined} />;
  }
  const summary = <>
    {selectionNotice && <small role="status" className="trend-selection-notice">{selectionNotice}</small>}
    {selectionSummary}
  </>;
  const toolbar = <header className="asset-trend-panel__toolbar">
    {title && <h2>{title}</h2>}
    {metricControls}
    {!hideRange && <AssetTrendRangeControls range={range} />}
    <div className="trend-actions">
      <VibeButton variant="outline" size="compact" type="button" shape="square" title="展开走势" aria-label="展开走势" disabled={!!chartStatus} onClick={() => setExpanded(true)}>
        <VibeIcon name="fullscreen" still />
      </VibeButton>
    </div>
  </header>;
  return <div className="asset-trend-panel" aria-busy={range.pending || undefined}>
    {toolbar}
    {children}
    {!expanded && summary}
    {draw(false)}
    {expanded && <VibeDialog title={chart.ariaLabel} titleId={id} className="expanded-trend"
      onClose={() => setExpanded(false)}
      actions={<VibeButton type="button" onClick={() => setExpanded(false)}>收起走势</VibeButton>}>
      <div className="asset-trend-panel__toolbar">
        {metricControls}
        <AssetTrendRangeControls range={range} />
      </div>
      {summary}
      {draw(true)}
      {expandedDetails}
    </VibeDialog>}
  </div>;
}

export function AssetTrendRangeControls({ range }: { range: AssetTrendRange }) {
  const bounds = trendRangeBounds(range.preset, range.currentDay, range.firstDay, range.customRange);
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState(false);
  const { annual } = range;
  const dates = bounds ? dateSpan(bounds.startDay, bounds.endDay) : "自定义日期";
  const pastYear = bounds && bounds.startDay !== bounds.endDay &&
    bounds.startDay.slice(0,4) === bounds.endDay.slice(0,4) && !bounds.endDay.startsWith(range.currentDay.slice(0,4));
  const label = annual?.year ? annual.year + " 年" :
    range.preset === "all" ? "记账以来" : pastYear ? bounds.startDay.slice(0,4) + "/" + dates : dates;
  const anchor = annual?.year ?? (bounds?.endDay ?? range.currentDay).slice(0,4);
  const index = annual?.years.indexOf(anchor) ?? -1;
  function stepYear(direction: 1 | -1) {
    const target = index >= 0 ? annual?.years[index + direction] : undefined;
    const previous = direction === 1;
    return <VibeButton type="button" size="compact" variant="text" shape="square"
      aria-label={previous ? "上一年" : "下一年"} disabled={!target || range.pending}
      onClick={() => target && annual?.onYear(target)}>
      <VibeIcon name="chevron" still />
    </VibeButton>;
  }
  const quickRanges = (
      <VibeSegmentedControl
        label="分析区间"
        options={RANGE_OPTIONS}
        value={range.preset === "custom" ? null : range.preset}
        disabled={range.pending}
        onValueChange={preset => range.onChange(preset, null)}
      />
  );
  return <>
    <div className="asset-trend-panel__range">
      {annual ? <>
        <div className="earnings-shortcuts">{quickRanges}</div>
        <div className="earnings-year">
          {stepYear(1)}
          <Popover open={open} onOpenChange={setOpen}>
            <PopoverTrigger render={<VibeButtonSurface type="button" className="trend-dates earnings-dates" variant="text"
              size="compact" disabled={range.pending} aria-label={"选择日期：" + label}>
              {label}
            </VibeButtonSurface>} />
            <PopoverContent className="trend-period-menu" aria-label="选择分析区间" align="center" sideOffset={6} collisionPadding={12}>
              {annual.years.map(year => <VibeButton key={year} type="button" variant="text" size="compact"
                aria-pressed={annual.year === year} onClick={() => {
                  setOpen(false);
                  annual.onYear(year);
                }}>
                {year} 年{annual.year === year && <VibeIcon name="check" still />}
              </VibeButton>)}
              <div className="trend-custom-action">
                <VibeButton type="button" variant="text" size="compact" onClick={() => {
                  setOpen(false);
                  setEditing(true);
                }}>自定义日期<VibeIcon name="calendar" still /></VibeButton>
              </div>
            </PopoverContent>
          </Popover>
          {stepYear(-1)}
        </div>
      </> : <>
        <VibeButton aria-label="选择日期" title="选择日期" aria-haspopup="dialog"
          className="trend-dates" variant="text" type="button" size="compact"
          disabled={range.pending} onClick={() => setEditing(true)}>
          {dates}
          <VibeIcon name="calendar" still />
        </VibeButton>
        {quickRanges}
      </>}
    </div>
    {editing && <TrendDateDialog range={range} bounds={bounds} onClose={() => setEditing(false)} />}
  </>;
}
