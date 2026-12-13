"use client";

import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from "@ui-sdk/react/collapsible";
import { useEffect, useMemo, useRef, useState } from "react";

import { assetSourceDisplayName } from "@/domain/asset-source-display-name";
import { isBookMemberOnDay } from "@/domain/source-investment-book";
import { daysForTrendRange, type TrendRange } from "@/domain/daily-trend-observations";
import type { DataHealthSource, HistoryCoverage, HistoryState } from "@/ui/data-checks-model";
import { VibeButton, VibeButtonSurface } from "@/ui/vibe/vibe-button";
import { VibeStatusTag } from "@/ui/vibe/vibe-data-instrument";
import { VibeSelect } from "@/ui/vibe/vibe-field";
import { useAssetSourceFilter } from "@/ui/use-asset-source-filter";
import { useTablePagination, VibeTablePagination } from "@/ui/vibe/vibe-table-pagination";

type HistorySource = Pick<DataHealthSource, "id" | "kind" | "label" | "displayName">;
type TimeRange = Extract<TrendRange, "7d" | "30d" | "all">;
type HistoryFilter = typeof STATUS_OPTIONS[number]["value"];

const TIME_RANGE_OPTIONS = [
  { value: "7d", label: "最近 7 天" },
  { value: "30d", label: "最近 30 天" },
  { value: "all", label: "全部已有观测" },
] as const;

const STATUS_OPTIONS = [
  { value: "all", label: "全部状态" },
  { value: "complete", label: "仅完整" },
  { value: "issues", label: "缺口与不完整" },
  { value: "gap", label: "仅数据缺口" },
  { value: "incomplete", label: "仅不完整观测" },
  { value: "expired", label: "含过期数据" },
] as const;

function matchesStatus(state: HistoryState, filter: HistoryFilter): boolean {
  const incomplete = state === "incomplete" || state === "incomplete-expired";
  switch (filter) {
    case "all": return true;
    case "complete": return state === "complete" || state === "expired";
    case "issues": return state === "gap" || incomplete;
    case "gap": return state === "gap";
    case "incomplete": return incomplete;
    case "expired": return state === "expired" || state === "incomplete-expired";
  }
}

const HISTORY_STATUS = {
  complete: { label: "完整", tone: "success" },
  expired: { label: "完整但过期", tone: "warning" },
  incomplete: { label: "不完整", tone: "warning" },
  "incomplete-expired": { label: "不完整且过期", tone: "warning" },
  gap: { label: "数据缺口", tone: "muted" },
} as const;

function historyEntries(
  coverage: HistoryCoverage,
  currentDay: string,
  range: TimeRange,
  source: HistorySource | null,
): { day: string; state: HistoryState }[] {
  if (!coverage.firstDay || coverage.firstDay > currentDay) return [];
  const observations = source ? coverage.bySource.get(source.id) : coverage.portfolio;
  if (!observations) return [];
  const scopes = (source ? [source.id] : [...coverage.bySource.keys()]).map(id => ({
    period: coverage.periods.get(id),
    dates: coverage.bySource.get(id),
  }));
  const days = daysForTrendRange(range, currentDay, coverage.firstDay);
  // 整天漏采时沿用此前最后一次观测的来源范围，区间第一天也可能在缺口中。
  let scopeDay = "";
  if (days[0] > coverage.firstDay && !coverage.portfolio.has(days[0])) {
    for (const day of coverage.portfolio.keys()) {
      if (day < days[0] && day > scopeDay) scopeDay = day;
    }
  }
  const entries: { day: string; state: HistoryState }[] = [];
  for (const day of days) {
    if (coverage.portfolio.has(day)) scopeDay = day;
    if (scopeDay && scopes.some(({ period, dates }) =>
      period ? isBookMemberOnDay(period, day) : dates?.has(scopeDay))) {
      entries.push({ day, state: observations.get(day) ?? "gap" });
    }
  }
  return entries.reverse();
}

function historyDetail(state: HistoryState, source: HistorySource | null) {
  const scope = source ? "来源观测" : "观测";
  switch (state) {
    case "complete": return source ? "来源观测完整" : "所有已纳入来源均有完整观测";
    case "expired": return `${scope}包含过期数据`;
    case "incomplete-expired": return `${scope}不完整，包含过期数据`;
    case "incomplete": return source ? "来源观测不完整" : "观测包含未估值或不完整来源";
    case "gap": return source ? `没有 ${assetSourceDisplayName(source)} 观测` : "没有每日趋势观测";
  }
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
      if (window.history.state === null) {
        window.history.replaceState(null, "", window.location.href);
      }
      setOpen(true);
      trigger.current?.focus({ preventScroll: true });
    }
    followHistoryLink();
    window.addEventListener("hashchange", followHistoryLink);
    return () => window.removeEventListener("hashchange", followHistoryLink);
  }, []);

  const [range, setRange] = useState<TimeRange>("30d");
  const { sourceId, setSourceId, selectedSource, sourceOptions } = useAssetSourceFilter(sources);
  const [status, setStatus] = useState<HistoryFilter>("issues");
  const { entries, incompleteCount, gapCount, expiredCount } = useMemo(() => {
    const entries = historyEntries(coverage, currentDay, range, selectedSource);
    let incompleteCount = 0;
    let gapCount = 0;
    let expiredCount = 0;
    for (const { state } of entries) {
      if (matchesStatus(state, "incomplete")) incompleteCount++;
      else if (state === "gap") gapCount++;
      else if (state === "expired") expiredCount++;
    }
    return { entries, incompleteCount, gapCount, expiredCount };
  }, [currentDay, coverage, range, selectedSource]);
  const filteredEntries = useMemo(
    () => entries.filter(entry => matchesStatus(entry.state, status)),
    [entries, status],
  );
  const pagination = useTablePagination(filteredEntries, JSON.stringify([range, sourceId, status]));
  const rangeLabel = TIME_RANGE_OPTIONS.find((option) => option.value === range)?.label;
  const coverageSummary = entries.length === 0 ? "暂无历史观测"
    : incompleteCount > 0 || gapCount > 0
      ? <><span>不完整历史 {incompleteCount} 天</span>，<span>数据缺口 {gapCount} 天</span></>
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
      <header className="data-maintenance-subheading">
        <h3>历史覆盖</h3>
        <CollapsibleTrigger ref={trigger} render={props => (
          <VibeButtonSurface {...props} variant="outline" aria-label={open ? "收起历史覆盖" : "查看历史覆盖"}>
            {open ? "收起" : "查看"}
          </VibeButtonSurface>
        )} />
      </header>
      <p className="data-health-history__summary">
        {selectedSource ? `${assetSourceDisplayName(selectedSource)}，` : ""}
        <span>{rangeLabel}</span>，{coverageSummary}
        {expiredCount > 0 ? <>，<span>完整但过期 {expiredCount} 天</span></> : null}
      </p>
      <CollapsiblePanel id="history-coverage-details">
        <div className="data-health-filters">
          <VibeSelect
            fieldId="data-health-source"
            label="来源"
            onValueChange={setSourceId}
            options={sourceOptions}
            value={sourceId}
            variant="wide"
          />
          <VibeSelect<TimeRange>
            fieldId="data-health-range"
            label="时间范围"
            onValueChange={setRange}
            options={TIME_RANGE_OPTIONS}
            value={range}
            variant="wide"
          />
          <VibeSelect<HistoryFilter>
            fieldId="data-health-status"
            label="观测状态"
            onValueChange={setStatus}
            options={STATUS_OPTIONS}
            value={status}
            variant="wide"
          />
        </div>
        {gapCount > 0 && matchesStatus("gap", status) ? (
          <p className="data-health-history__hint">缺口表示当天没有观测，与当前同步状态无关。</p>
        ) : null}
        {filteredEntries.length === 0 ? (
          <div className="empty-state" role="status">
            <p className="empty-title">
              {!entries.length ? "暂无历史观测" : status === "issues"
                ? "无数据缺口或不完整记录"
                : "无匹配记录"}
            </p>
            {entries.length > 0 ? (
              <VibeButton variant="text" onClick={() => {
                setStatus("all");
                document.getElementById("data-health-status")?.focus();
              }}>
                查看全部状态
              </VibeButton>
            ) : null}
          </div>
        ) : (
          <ol className="data-health-history__list" {...pagination.listProps}>
            {pagination.visibleItems.map(({ day, state }) => (
              <li data-state={state} key={day}>
                <time dateTime={day}>{day}</time>
                <VibeStatusTag tone={HISTORY_STATUS[state].tone}>{HISTORY_STATUS[state].label}</VibeStatusTag>
                <p>{historyDetail(state, selectedSource)}</p>
              </li>
            ))}
          </ol>
        )}
        <VibeTablePagination label="历史覆盖分页" pagination={pagination.controls} />
      </CollapsiblePanel>
    </Collapsible>
  );
}
