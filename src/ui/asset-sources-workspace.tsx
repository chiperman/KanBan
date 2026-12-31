"use client";

import { useMemo } from "react";
import { assetSourceDisplayName } from "@/domain/asset-source-display-name";
import { hasPortfolioSnapshot, type WorkbenchSource } from "@/domain/asset-sources";
import { hasManualAssetRecord } from "@/domain/manual-asset-records";
import { compareNullableDecimalDescending, longbridgeReferenceRates, type ReportingCurrency } from "@/domain/valuation";
import { AssetsHeader } from "@/ui/assets-header";
import { AssetFinancialValue } from "@/ui/asset-financial-value";
import { formatAssetAmount } from "@/ui/asset-price-display";
import { sourceRecoveryAction, sourceSyncFailureReason, sourceSummaryStatus, sourceSyncStatus } from "@/ui/asset-source-status";
import type { OverviewPrior } from "@/domain/overview-history";
import { buildOverviewSources } from "@/ui/daily-overview/sources-model";
import { LongbridgeRealtimeNotice } from "@/ui/longbridge-realtime-notice";
import { profitDirection, type ProfitColorScheme } from "@/ui/profit-color-scheme";
import { SourceCoverage } from "./source-coverage";
import { accountGroups, sourceDescription } from "./source-description";
import { formatShanghaiShortDateTime } from "@/ui/shanghai-date-time";
import { signedAmount } from "@/ui/signed-amount";
import { useLongbridgeRealtime } from "@/ui/use-longbridge-realtime";
import { useTzzbSources } from "./tzzb-display";
import { isLocalTzzbSource } from "./tzzb-sources";
import { accountHref } from "./portfolio-navigation";
import { VibeButton, VibeLink } from "@/ui/vibe/vibe-button";
import { VibeStatusTag } from "@/ui/vibe/vibe-data-instrument";
import { SourceSymbol } from "./source-symbol";
import { VibeSearchField } from "@/ui/vibe/vibe-field";
import { VibeSegmentedControl } from "@/ui/vibe/vibe-segmented-control";
import { VibeNotice } from "@/ui/vibe/vibe-notice";
import { useWorkbenchDisplayPreferences } from "@/ui/workbench-display-preferences";
import { useSourceDirectoryState, type SortKey, type SourceFilter } from "./source-directory-state";

function searchKey(value: string) {
  return value.normalize("NFKC").toLowerCase().replace(/\s+/g, "");
}

export function AssetSourcesWorkspace({ sources, currentDay, prior, coverage, cleanupPending, profitColorScheme }: {
  sources: WorkbenchSource[];
  currentDay: string;
  prior: Record<ReportingCurrency, OverviewPrior>;
  coverage: Record<string, string[] | null>;
  cleanupPending: boolean;
  profitColorScheme: ProfitColorScheme;
}) {
  const { currency, showSensitiveInfo } = useWorkbenchDisplayPreferences();
  const displaySources = useTzzbSources(sources);
  const { liveSources, active, state, retry } = useLongbridgeRealtime(displaySources);
  const previous = prior[currency];
  const { filter, setFilter, query, setQuery, sort, setSort } = useSourceDirectoryState();
  const rows = useMemo(() => {
    const { sourceSummaries } = buildOverviewSources({
      currentDay, currency, longbridgeRates: longbridgeReferenceRates(liveSources),
      priorObservation: previous, recordedSources: liveSources.filter(source => hasPortfolioSnapshot(source) && hasManualAssetRecord(source)),
    });
    const summaries = new Map(sourceSummaries.map(row => [row.source.id, row]));
    return liveSources.map(source => {
      const summary = summaries.get(source.id);
      const comparison = summary?.comparison;
      return {
        source, name: assetSourceDisplayName(source), ...sourceDescription(source),
        amount: summary?.amount ?? null,
        incomplete: summary?.incomplete,
        change: comparison?.state === "changed" ? comparison.change : null,
      };
    });
  }, [currentDay, currency, previous, liveSources]);

  const manualCount = rows.filter(row => row.source.kind === "manual").length;
  const key = searchKey(query);
  const visible = rows.filter(({ source, name, type, provider, method, group }) =>
    (filter === "all" || (source.kind === "manual") === (filter === "manual")) &&
    searchKey([name, type, provider, method, group].join(" ")).includes(key));
  if (showSensitiveInfo) {
    visible.sort((a, b) => {
      const left = a[sort.key], right = b[sort.key];
      // Missing values stay last in both directions.
      return sort.descending || left === null || right === null
        ? compareNullableDecimalDescending(left, right)
        : compareNullableDecimalDescending(right, left);
    });
  }

  function sortable(column: SortKey, label: string) {
    const direction = !showSensitiveInfo || sort.key !== column ? undefined
      : sort.descending ? "descending" : "ascending";
    return <th scope="col" aria-sort={direction}>
      {showSensitiveInfo ? <VibeButton variant="text" type="button" size="compact"
        onClick={() => setSort({ key: column, descending: direction !== "descending" })}>
        {label}<span aria-hidden="true">{direction ? direction === "descending" ? "↓" : "↑" : "↕"}</span>
      </VibeButton> : label}
    </th>;
  }

  return (
    <section className="source-directory" aria-labelledby="assets-holdings-title">
      <AssetsHeader realtimeActive={active} realtimeState={state} />
      {cleanupPending ? <VibeNotice role="status" tone="warning">来源数据已删除。凭证或长桥历史归档暂未清理，服务启动时会自动重试。</VibeNotice> : null}
      <LongbridgeRealtimeNotice state={state} retry={retry} sourceId={sources.find(source => source.kind === "longbridge" && source.lifecycle !== "disconnected")?.id} />
      {rows.length === 0 ? <p className="assets-holdings__empty">尚未接入资产来源</p> : (
        <>
          <div className="source-directory__toolbar">
            <VibeSegmentedControl<SourceFilter> label="来源类型" value={filter} onValueChange={setFilter}
              options={[
                { value: "all", label: "全部", count: rows.length },
                { value: "auto", label: "自动同步", count: rows.length - manualCount },
                { value: "manual", label: "手工记录", count: manualCount },
              ]} />
            <span className="source-directory__basis">{currency}{previous && ` · 较 ${previous.day} 变化`}</span>
            <VibeSearchField fieldId="source-search" label="搜索来源" hideLabel placeholder="搜索来源"
              value={query} onValueChange={setQuery} />
          </div>
          {visible.length === 0 ? <div className="source-directory__empty" role="status">
            没有匹配的来源
            <VibeButton type="button" variant="text" onClick={() => { setQuery(""); setFilter("all"); }}>清空筛选</VibeButton>
          </div> : (
            <>
              <table aria-label={`资产来源（${currency}）`}>
                <thead>
                  <tr>
                    <th scope="col">账户</th>
                    <th scope="col">数据来源</th>
                    <th scope="col">连接状态</th>
                    {sortable("amount", "账户总额")}
                    {sortable("change", "变动金额")}
                    <th scope="col">最近更新</th>
                    <th scope="col">历史覆盖 · 近 30 天</th>
                    <th scope="col">操作</th>
                  </tr>
                </thead>
                {accountGroups.map(group => {
                  const accounts = visible.filter(row => row.group === group);
                  if (!accounts.length) return null;
                  return <tbody key={group}>
                    <tr className="source-directory__group"><th colSpan={8} scope="rowgroup">{group} <small>{accounts.length}</small></th></tr>
                    {accounts.map(({ source, name, amount, change, incomplete, type, provider, method }) => {
                      const status = sourceSummaryStatus(source);
                      const local = isLocalTzzbSource(source);
                      const localStatus = local ? sourceSyncStatus(source) : null;
                      const recovery = localStatus ? sourceRecoveryAction(source) : null;
                      const failureReason = localStatus ? sourceSyncFailureReason(source) : null;
                      const path = `/asset-sources/${encodeURIComponent(source.id)}`;
                      const href = local ? accountHref(source.id, "/asset-sources") : path + "?returnTo=/asset-sources";
                      const recorded = hasPortfolioSnapshot(source) && hasManualAssetRecord(source);
                      const updated = source.kind === "manual" ? source.snapshot.syncedAt : source.sync.lastSuccessfulAt;
                      return (
                        <tr key={source.id}>
                          <td data-label="账户"><VibeLink variant="text" className="source-directory__name" href={href} aria-label={name} wrap>
                            <SourceSymbol source={source} /><span>{name}{name !== type && <small>{type}</small>}</span>
                          </VibeLink></td>
                          <td data-label="数据来源">{provider}{method && <small>{method}</small>}</td>
                          <td data-label="连接状态">
                            <VibeStatusTag tone={status.tone}>{status.label}</VibeStatusTag>
                            {failureReason ? <small>{failureReason}</small> : null}
                          </td>
                          <td data-label="账户总额">
                            {!hasPortfolioSnapshot(source) ? "仅历史记录" : !recorded ? "—" : amount === null ? "无法折算" : (
                              <AssetFinancialValue>{showSensitiveInfo ? formatAssetAmount(amount) : "••••••"}</AssetFinancialValue>
                            )}
                            {incomplete && amount !== null ? <small>估值不完整</small> : null}
                            {local && source.quoteValuation?.applied && amount !== null ? <small>长桥行情另示，不改账本</small> : null}
                          </td>
                          <td data-label="变动金额">
                            {change === null ? "—" : (
                              <strong className="profit-color-value" data-profit-color-scheme={profitColorScheme}
                                data-profit-direction={showSensitiveInfo ? profitDirection(change) : "neutral"}>
                                <AssetFinancialValue>{showSensitiveInfo ? signedAmount(change, formatAssetAmount) : "••••••"}</AssetFinancialValue>
                              </strong>
                            )}
                          </td>
                          <td data-label="最近更新">{recorded && updated ? formatShanghaiShortDateTime(updated) : "—"}</td>
                          <td data-label="历史覆盖">
                            {local ? "暂无同步历史" : <SourceCoverage currentDay={currentDay} recorded={coverage[source.id]} />}
                          </td>
                          <td data-label="操作"><div className="source-directory__actions">
                            {source.kind === "manual" ? (
                              <VibeLink variant="text" size="compact" href={`${href}&action=update`} aria-label={`更新余额 · ${name}`}>更新余额</VibeLink>
                            ) : null}
                            <VibeLink variant="text" size="compact"
                              href={local ? "/asset-sources/tzzb?from=sources" : `${path}?view=manage&returnTo=/asset-sources`}
                              aria-label={`${recovery?.label ?? "管理"} ${name}`}>{recovery?.label ?? "管理"}</VibeLink>
                          </div></td>
                        </tr>
                      );
                    })}
                  </tbody>;
                })}
              </table>
              <div className="source-directory__legend">
                {visible.some(row => row.source.kind === "longbridge") && <span>长桥账户总额已含持仓与现金。</span>}
                <span>每日快照 · 近 30 天　<i /> 有记录　<i /> 无记录</span>
              </div>
            </>
          )}
        </>
      )}
    </section>
  );
}
