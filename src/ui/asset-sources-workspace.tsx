"use client";

import { useMemo, useState } from "react";
import { assetSourceDisplayName } from "@/domain/asset-source-display-name";
import type { WorkbenchSource } from "@/domain/asset-sources";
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
import { formatShanghaiDateTime } from "@/ui/shanghai-date-time";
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

type SortKey = "amount" | "change";
type SourceFilter = "all" | "auto" | "manual";

function searchKey(value: string) {
  return value.normalize("NFKC").toLowerCase().replace(/\s+/g, "");
}

export function AssetSourcesWorkspace({ sources, currentDay, prior, cleanupPending, profitColorScheme }: {
  sources: WorkbenchSource[];
  currentDay: string;
  prior: Record<ReportingCurrency, OverviewPrior>;
  cleanupPending: boolean;
  profitColorScheme: ProfitColorScheme;
}) {
  const { currency, showSensitiveInfo } = useWorkbenchDisplayPreferences();
  const displaySources = useTzzbSources(sources);
  const { liveSources, active, state, retry } = useLongbridgeRealtime(displaySources);
  const previous = prior[currency];
  const [filter, setFilter] = useState<SourceFilter>("all");
  const [query, setQuery] = useState("");
  const [sort, setSort] = useState<{ key: SortKey; descending: boolean }>({ key: "amount", descending: true });
  const rows = useMemo(() => {
    const { sourceSummaries } = buildOverviewSources({
      currentDay, currency, longbridgeRates: longbridgeReferenceRates(liveSources),
      priorObservation: previous, recordedSources: liveSources.filter(hasManualAssetRecord),
    });
    const summaries = new Map(sourceSummaries.map(row => [row.source.id, row]));
    return liveSources.map(source => {
      const summary = summaries.get(source.id);
      const comparison = summary?.comparison;
      return {
        source, name: assetSourceDisplayName(source),
        amount: summary?.amount ?? null,
        incomplete: summary?.incomplete,
        change: comparison?.state === "changed" ? comparison.change : null,
      };
    });
  }, [currentDay, currency, previous, liveSources]);

  const manualCount = rows.filter(row => row.source.kind === "manual").length;
  const key = searchKey(query);
  const visible = rows.filter(({ source, name }) =>
    (filter === "all" || (source.kind === "manual") === (filter === "manual")) &&
    searchKey(name).includes(key));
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
            <table aria-label={`资产来源（${currency}）`}>
              <thead>
                <tr>
                  <th scope="col">来源</th>
                  {sortable("amount", "当前金额")}
                  {sortable("change", "变动金额")}
                  <th scope="col">最近更新</th>
                  <th scope="col">状态</th>
                  <th scope="col">操作</th>
                </tr>
              </thead>
              <tbody>
                {visible.map(({ source, name, amount, change, incomplete }) => {
                  const status = sourceSummaryStatus(source);
                  const local = isLocalTzzbSource(source);
                  const localStatus = local ? sourceSyncStatus(source) : null;
                  const recovery = localStatus ? sourceRecoveryAction(source) : null;
                  const failureReason = localStatus ? sourceSyncFailureReason(source) : null;
                  const href = local ? accountHref(source.id, "/asset-sources") : `/asset-sources/${encodeURIComponent(source.id)}`;
                  const recorded = hasManualAssetRecord(source);
                  const updated = source.kind === "manual" ? source.snapshot.syncedAt : source.sync.lastSuccessfulAt;
                  return (
                    <tr key={source.id}>
                      <td data-label="来源"><VibeLink variant="text" className="source-directory__name" href={href} wrap>
                        <SourceSymbol source={source} /><span>{name}</span>
                      </VibeLink></td>
                      <td data-label="当前金额">
                        {!recorded ? "—" : amount === null ? "无法折算" : (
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
                      <td data-label="最近更新">{recorded && updated ? formatShanghaiDateTime(updated) : "—"}</td>
                      <td data-label="状态">
                        <VibeStatusTag tone={status.tone}>{status.label}</VibeStatusTag>
                        {failureReason ? <small>{failureReason}</small> : null}
                      </td>
                      <td data-label="操作"><div className="source-directory__actions">
                        {source.kind === "manual" ? (
                          <VibeLink variant="text" size="compact" href={`${href}?action=update`} aria-label={`更新余额 · ${name}`}>更新余额</VibeLink>
                        ) : null}
                        <VibeLink variant="text" size="compact"
                          href={local ? "/asset-sources/tzzb?from=sources" : `${href}?view=manage`}
                          aria-label={`${recovery?.label ?? "管理"} ${name}`}>{recovery?.label ?? "管理"}</VibeLink>
                      </div></td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </>
      )}
    </section>
  );
}
