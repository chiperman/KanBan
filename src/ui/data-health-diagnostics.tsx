"use client";

import { useMemo, useState } from "react";

import { assetSourceDisplayName } from "@/domain/asset-source-display-name";
import { isBookMemberOnDay } from "@/domain/source-investment-book";
import { daysForTrendRange, type TrendRange } from "@/domain/daily-trend-observations";
import type { DataHealthSource, HistoryCoverage, HistoryState } from "@/ui/data-checks-model";
import { DataMaintenanceRow } from "@/ui/data-maintenance-row";
import { VibeDialog } from "@/ui/vibe/vibe-dialog";
import { VibeNotice } from "@/ui/vibe/vibe-notice";
import { VibeButton } from "@/ui/vibe/vibe-button";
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
  { value: "all", label: "全部记录" },
] as const;

const STATUS_OPTIONS = [
  { value: "all", label: "全部状态" },
  { value: "complete", label: "仅完整" },
  { value: "issues", label: "需关注" },
  { value: "gap", label: "仅数据缺口" },
  { value: "incomplete", label: "仅不完整" },
  { value: "expired", label: "含过期数据" },
] as const;

function matchesStatus(state: HistoryState, filter: HistoryFilter): boolean {
  const incomplete = state === "incomplete" || state === "incomplete-expired";
  switch (filter) {
    case "all": return true;
    case "complete": return state === "complete" || state === "expired";
    case "issues": return state !== "complete";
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
  const scope = source ? "账户观测" : "观测";
  switch (state) {
    case "complete": return source ? "账户观测完整" : "所有已纳入账户均有完整观测";
    case "expired": return `${scope}包含过期数据`;
    case "incomplete-expired": return `${scope}不完整，包含过期数据`;
    case "incomplete": return source ? "账户观测不完整" : "观测包含未估值或不完整账户";
    case "gap": return source ? `没有 ${assetSourceDisplayName(source)} 观测` : "没有每日趋势观测";
  }
}

interface HistoryProps {
  currentDay: string;
  coverage: HistoryCoverage;
  sources: HistorySource[];
}

function historySummary(entries: ReturnType<typeof historyEntries>, today: string) {
  const issues = entries.filter(({ state }) => state !== "complete");
  if (!issues.length) return null;
  const { day, state } = issues[0];
  const when = day === today ? "今天" : `${Number(day.slice(5, 7))} 月 ${Number(day.slice(8))} 日`;
  const reason = state === "gap" ? "缺失" : state === "expired" ? "过期" : "不完整";
  const label = issues.length === 1 ? when + reason
    : issues.every(item => item.state === state) ? `${issues.length} 天${reason}` : `${issues.length} 天需关注`;
  const counts = new Map<string, number>();
  for (const { state } of issues) {
    const name = state === "gap" ? "缺失" : state === "expired" ? "过期"
      : state === "incomplete-expired" ? "不完整且过期" : "不完整";
    counts.set(name, (counts.get(name) ?? 0) + 1);
  }
  const detail = issues.length > 1 ? "近 30 天 · " + Array.from(counts, ([name, count]) => `${name} ${count} 天`).join(" · ")
    : state === "gap" ? "当天没有可用的记录。"
    : state === "expired" ? "当天的记录含有过期数据。" : "当天有账户未完成估值或同步。";
  return { label, detail };
}

export function DataHealthDiagnostics({ settlementIssue, ...props }: HistoryProps & { settlementIssue: string | null }) {
  const [open, setOpen] = useState(false);
  const { coverage, currentDay } = props;
  const recent = useMemo(() => historyEntries(coverage, currentDay, "30d", null), [coverage, currentDay]);
  const issue = historySummary(recent, currentDay);
  const summary = issue?.label ?? (settlementIssue ? "日结需检查" : recent.length ? "完整" : "暂无记录");

  return <DataMaintenanceRow
    id="history-coverage" title="历史记录" summary={summary} tone={issue || settlementIssue ? "warning" : undefined}
  >
    {settlementIssue && <VibeNotice tone="warning">{settlementIssue}</VibeNotice>}
    <div className="data-maintenance-detail">
      <p>{!recent.length ? "近 30 天暂无记录。" : issue?.detail ?? "近 30 天已有记录完整。"}</p>
      <VibeButton type="button" variant="outline" size="compact" onClick={() => setOpen(true)}>查看记录</VibeButton>
    </div>
    {open && <HistoryDialog {...props} issuesOnly={!!issue} onClose={() => setOpen(false)} />}
  </DataMaintenanceRow>;
}

function HistoryDialog({ currentDay, coverage, sources, issuesOnly, onClose }: HistoryProps & {
  issuesOnly: boolean;
  onClose(): void;
}) {
  const [range, setRange] = useState<TimeRange>("30d");
  const { sourceId, setSourceId, selectedSource, sourceOptions } = useAssetSourceFilter(sources);
  const [status, setStatus] = useState<HistoryFilter>(issuesOnly ? "issues" : "all");
  const entries = useMemo(
    () => historyEntries(coverage, currentDay, range, selectedSource),
    [currentDay, coverage, range, selectedSource],
  );
  const filteredEntries = useMemo(
    () => entries.filter(entry => matchesStatus(entry.state, status)),
    [entries, status],
  );
  const pagination = useTablePagination(filteredEntries, JSON.stringify([range, sourceId, status]));

  return (
    <VibeDialog
      title="历史记录"
      titleId="data-health-history-title"
      className="data-health-history"
      data-testid="data-health-history"
      onClose={onClose}
      actions={<VibeButton type="button" onClick={onClose}>关闭</VibeButton>}
    >
      <div className="data-health-filters">
        <VibeSelect
          fieldId="data-health-source"
          label="账户"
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
          label="记录状态"
          onValueChange={setStatus}
          options={STATUS_OPTIONS}
          value={status}
          variant="wide"
        />
      </div>
      {filteredEntries.some(entry => entry.state === "gap") ? (
        <p className="data-health-history__hint">缺口表示当天没有观测，与当前同步状态无关。</p>
      ) : null}
      {filteredEntries.length === 0 ? (
        <div className="empty-state" role="status">
          <p className="empty-title">
            {!entries.length ? "暂无历史记录" : status === "issues"
              ? "没有需要关注的记录"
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
      <VibeTablePagination label="历史记录分页" pagination={pagination.controls} />
    </VibeDialog>
  );
}
