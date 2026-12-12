"use client";

import dynamic from "next/dynamic";
import { useId, useState, type ReactNode } from "react";
import {
  calendarTrendRange,
  trendRangeBounds,
  type InvestmentPerformanceCustomRange,
  type InvestmentPerformanceIntervalPreset,
} from "@/domain/investment-performance-trend";
import type { AssetTrendChartProps } from "@/ui/asset-trend/shared";
import { VibeButton } from "@/ui/vibe/vibe-button";
import { VibeRadio, VibeRadioGroup } from "@/ui/vibe/vibe-radio";
import { VibeDateRangeField } from "@/ui/vibe/vibe-date-field";
import { VibeDialog } from "@/ui/vibe/vibe-dialog";
import { VibeIcon } from "@/ui/vibe/vibe-icon";
import { useWorkbenchDisplayPreferences } from "@/ui/workbench-display-preferences";

const AssetTrendChart = dynamic(() => import("./asset-trend-chart").then(module => module.AssetTrendChart));

const RANGE_OPTIONS = [
  { value: "7d", label: "1周" },
  { value: "1m", label: "1月" },
  { value: "6m", label: "半年" },
  { value: "1y", label: "1年" },
  { value: "all", label: "全部" },
] as const;

const CALENDAR_RANGES = [
  { value: "month-to-date", label: "本月" },
  { value: "previous-month", label: "上月" },
  { value: "year-to-date", label: "本年" },
  { value: "previous-year", label: "去年" },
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
};

export function useAssetTrendRange(initialSelection?: Pick<AssetTrendRangeSelection, "preset" | "customRange">): AssetTrendRangeSelection {
  const [selection, setSelection] = useState<{
    preset: InvestmentPerformanceIntervalPreset;
    customRange: InvestmentPerformanceCustomRange | null;
  }>(initialSelection ?? { preset: "all", customRange: null });
  return {
    ...selection,
    onChange: (preset, customRange) => setSelection({ preset, customRange }),
  };
}

export function AssetTrendPanel({
  range,
  metricControls,
  children,
  emptyMessage,
  title,
  showRangeControls = true,
  ...chart
}: Omit<AssetTrendChartProps, "currentDay" | "showDotFill"> & {
  range: AssetTrendRange;
  metricControls?: ReactNode;
  children?: ReactNode;
  emptyMessage?: string;
  title?: string;
  showRangeControls?: boolean;
}) {
  const { showTrendDots } = useWorkbenchDisplayPreferences();
  return <div
    className="asset-trend-panel"
    aria-busy={range.pending || undefined}
  >
    {metricControls}
    {title ? <header className="asset-trend-panel__toolbar">
      {title ? <h2>{title}</h2> : null}
    </header> : null}
    {children}
    <AssetTrendChart
      {...chart}
      currentDay={range.currentDay}
      showDotFill={showTrendDots}
      emptyMessage={emptyMessage}
    />
    {showRangeControls ? <AssetTrendRangeControls range={range} /> : null}
  </div>;
}

export function AssetTrendRangeControls({ range, showCustomRangeLabel = true }: {
  range: AssetTrendRange;
  showCustomRangeLabel?: boolean;
}) {
  const id = useId();
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState<[string, string]>([range.currentDay, range.currentDay]);
  const [startDay, endDay] = draft;
  const validRange = startDay !== "" && endDay !== "" &&
    startDay <= endDay && endDay <= range.currentDay;
  const rangeControl = (
    <div className="asset-trend-panel__range">
      <VibeRadioGroup
        className="asset-trend-panel__range-options"
        label="分析区间"
        value={range.preset === "custom" ? null : range.preset}
        disabled={range.pending}
        onValueChange={choosePreset}
      >
        {RANGE_OPTIONS.map(option => (
          <VibeRadio
            key={option.value}
            className="asset-trend-panel__range-option vibe-button--range"
            value={option.value}
            size="compact"
            variant="text"
          >{option.label}</VibeRadio>
        ))}
      </VibeRadioGroup>
      <VibeButton
        aria-label="自定义分析区间"
        aria-haspopup="dialog"
        aria-pressed={range.preset === "custom"}
        className="asset-trend-panel__custom-range vibe-button--range"
        disabled={range.pending}
        onClick={() => choosePreset("custom")}
        title="自定义分析区间"
        type="button"
        variant="text"
        size="compact"
        shape="square"
      ><VibeIcon name="calendar" still={range.pending} /></VibeButton>
    </div>
  );

  function choosePreset(preset: InvestmentPerformanceIntervalPreset) {
    if (preset !== "custom") {
      range.onChange(preset, null);
      return;
    }
    const bounds = trendRangeBounds(range.preset, range.currentDay, range.firstDay, range.customRange);
    setDraft([bounds?.startDay ?? range.currentDay, bounds?.endDay ?? range.currentDay]);
    setEditing(true);
  }

  return <>
    {showCustomRangeLabel && range.preset === "custom" && range.customRange ? <p className="investment-performance__custom-range-label">
      {range.customRange.startDay} 至 {range.customRange.endDay}
    </p> : null}
    {rangeControl}
    {editing ? <VibeDialog
      aria-label="自定义分析区间"
      className="vibe-date-range-dialog"
      title="自定义分析区间"
      titleId={`${id}-title`}
      description="按上海时间统计，缺少记录的日期留空。"
      onClose={() => setEditing(false)}
      onSubmit={event => {
        event.preventDefault();
        const invalidInput = event.currentTarget.querySelector<HTMLInputElement>('input[aria-invalid="true"]');
        if (invalidInput) {
          invalidInput.focus();
          return;
        }
        if (!validRange || range.pending) return;
        range.onChange("custom", { startDay, endDay });
        setEditing(false);
      }}
      actions={<>
        <VibeButton type="button" variant="text" onClick={() => setEditing(false)}>取消</VibeButton>
        <VibeButton type="submit" variant="primary" disabled={!validRange || range.pending}>应用区间</VibeButton>
      </>}
    >
      <VibeDateRangeField
        fieldId={`range-${id.replace(/[^a-zA-Z0-9_-]/g, "")}`}
        max={range.currentDay}
        value={draft}
        onValueChange={setDraft}
        presets={CALENDAR_RANGES.map(({ value, label }) => {
          const { startDay, endDay } = calendarTrendRange(value, range.currentDay);
          return { label, value: [startDay, endDay] };
        })}
      />
    </VibeDialog> : null}
  </>;
}
