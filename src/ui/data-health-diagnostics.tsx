"use client";

import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from "@ui-sdk/react/collapsible";
import { useEffect, useMemo, useRef, useState } from "react";

import { assetSourceDisplayName } from "@/domain/asset-source-display-name";
import { daysForTrendRange, type TrendRange } from "@/domain/daily-trend-observations";
import type { DataHealthSource, HistoryCoverage } from "@/ui/data-checks-model";
import { VibeButtonSurface } from "@/ui/vibe/vibe-button";
import { VibeSelect } from "@/ui/vibe/vibe-field";
import { useAssetSourceFilter } from "@/ui/use-asset-source-filter";
import { useTablePagination, VibeTablePagination } from "@/ui/vibe/vibe-table-pagination";

type HistorySource = Pick<DataHealthSource, "id" | "kind" | "label" | "displayName">;
type TimeRange = Extract<TrendRange, "7d" | "30d" | "all">;
type CompletenessFilter = "all" | "complete" | "incomplete";
type HistoryState = "complete" | "expired" | "incomplete" | "gap";

type HistoryEntry = {
  day: string;
  detail: string;
  state: HistoryState;
};

const TIME_RANGE_OPTIONS = [
  { value: "7d", label: "最近 7 天" },
  { value: "30d", label: "最近 30 天" },
  { value: "all", label: "全部已有观测" },
] as const;

const COMPLETENESS_OPTIONS = [
  { value: "all", label: "全部状态" },
  { value: "complete", label: "仅完整" },
  { value: "incomplete", label: "仅不完整" },
] as const;

function historyStatusLabel(state: HistoryState): string {
  if (state === "complete") return "完整";
  if (state === "expired") return "完整，数据过期";
  if (state === "gap") return "数据缺口";
  return "不完整历史";
}

function historyEntries(
  coverage: HistoryCoverage,
  currentDay: string,
  range: TimeRange,
  source: HistorySource | null,
): HistoryEntry[] {
  if (!coverage.firstDay) return [];
  const observations = source ? coverage.bySource.get(source.id) : coverage.portfolio;
  const scope = source ? "来源观测" : "观测";
  const missing = source ? `没有 ${assetSourceDisplayName(source)} 观测` : "没有每日趋势观测";
  return daysForTrendRange(range, currentDay, coverage.firstDay).map(day => {
    switch (observations?.get(day)) {
      case "complete":
        return { day, state: "complete", detail: source ? "来源观测完整" : "所有已纳入来源均有完整观测" };
      case "expired":
        return { day, state: "expired", detail: `${scope}包含过期数据` };
      case "incomplete-expired":
        return { day, state: "incomplete", detail: `${scope}不完整，包含过期数据` };
      case "incomplete":
        return { day, state: "incomplete", detail: source ? "来源观测不完整" : "观测包含未估值或不完整来源" };
      default:
        return { day, state: "gap", detail: missing };
    }
  });
}

export function DataHealthDiagnostics({
  currentDay,
  coverage,
  sources,
}: {
  currentDay: string;
  coverage: HistoryCoverage;
  sources: HistorySource[];
}) {
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    function followHistoryLink() {
      if (window.location.hash !== "#history-coverage") return;
      setOpen(true);
      trigger.current?.focus({ preventScroll: true });
    }
    followHistoryLink();
    window.addEventListener("hashchange", followHistoryLink);
    return () => window.removeEventListener("hashchange", followHistoryLink);
  }, []);

  const [range, setRange] = useState<TimeRange>("30d");
  const { sourceId, setSourceId, selectedSource, sourceOptions } = useAssetSourceFilter(sources);
  const [completeness, setCompleteness] = useState<CompletenessFilter>("incomplete");
  const entries = useMemo(
    () => historyEntries(coverage, currentDay, range, selectedSource),
    [currentDay, coverage, range, selectedSource],
  );
  const filteredEntries = entries.filter((entry) => {
    if (completeness === "all") return true;
    const complete = entry.state === "complete" || entry.state === "expired";
    return completeness === "complete" ? complete : !complete;
  });
  const pagination = useTablePagination(filteredEntries, JSON.stringify([range, sourceId, completeness]));
  const incompleteCount = entries.filter((entry) => entry.state === "incomplete").length;
  const gapCount = entries.filter((entry) => entry.state === "gap").length;
  const expiredCount = entries.filter((entry) => entry.state === "expired").length;
  const rangeLabel = TIME_RANGE_OPTIONS.find((option) => option.value === range)?.label;
  const coverageSummary = entries.length === 0 ? "暂无历史观测"
    : incompleteCount > 0 || gapCount > 0
      ? `不完整历史 ${incompleteCount} 天，数据缺口 ${gapCount} 天`
      : "观测完整";

  return (
    <Collapsible
      render={<section />}
      aria-label="历史观测"
      className="data-health-history"
      data-testid="data-health-history"
      id="history-coverage"
      open={open}
      onOpenChange={next => {
        setOpen(next);
        if (!next && window.location.hash === "#history-coverage") {
          window.history.replaceState(window.history.state, "", window.location.pathname + window.location.search);
        }
      }}
    >
      <div className="data-health-section-heading">
        <div>
          <h3>历史覆盖</h3>
          <p className="data-health-history__summary">
            {selectedSource ? `${assetSourceDisplayName(selectedSource)}，` : ""}
            {rangeLabel}，{coverageSummary}
            {expiredCount > 0 ? `，完整但过期 ${expiredCount} 天` : null}
          </p>
        </div>
        <CollapsibleTrigger ref={trigger} render={props => (
          <VibeButtonSurface {...props} variant="outline">
            {open ? "收起历史覆盖" : "查看历史覆盖"}
          </VibeButtonSurface>
        )} />
      </div>
      <CollapsiblePanel id="history-coverage-details">
        <p className="data-health-history__hint">
          数据缺口表示当天没有观测，不代表当前同步失败。
        </p>
        <div className="data-health-filters">
          <VibeSelect
            fieldId="data-health-range"
            label="时间范围"
            onValueChange={(value) => setRange(value as TimeRange)}
            options={TIME_RANGE_OPTIONS}
            value={range}
            variant="wide"
          />
          <VibeSelect
            fieldId="data-health-source"
            label="来源"
            onValueChange={setSourceId}
            options={sourceOptions}
            value={sourceId}
            variant="wide"
          />
          <VibeSelect
            fieldId="data-health-completeness"
            label="完整性"
            onValueChange={(value) => setCompleteness(value as CompletenessFilter)}
            options={COMPLETENESS_OPTIONS}
            value={completeness}
            variant="wide"
          />
        </div>
        {filteredEntries.length === 0 ? (
          <div className="empty-state" role="status">
            <p className="empty-title">
              {!entries.length ? "暂无历史观测" : completeness === "incomplete"
                ? "无数据缺口或不完整记录"
                : "无匹配记录"}
            </p>
          </div>
        ) : (
          <ol className="data-health-history__list" {...pagination.listProps}>
            {pagination.visibleItems.map((entry) => (
              <li data-state={entry.state} key={entry.day}>
                <p>{entry.day}，{historyStatusLabel(entry.state)}</p>
                <span>{entry.detail}</span>
              </li>
            ))}
          </ol>
        )}
        <VibeTablePagination label="历史覆盖分页" pagination={pagination.controls} />
      </CollapsiblePanel>
    </Collapsible>
  );
}
