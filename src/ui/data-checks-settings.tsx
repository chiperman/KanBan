import { PLUGIN_SERVICES } from "@/domain/plugin-services";
import type { BookMember } from "@/domain/source-investment-book";
import type { CollectionStatus } from "@/server/background-collection";
import type { DailyAssetTrendObservation, FormalSettlementExecution, FormalSettlementSchedulerStatus } from "@/server/ports";
import { assetRefreshSource } from "@/server/workbench-pages";
import { AssetSourceRecoveryAction } from "@/ui/asset-source-recovery";
import { sourceSyncFailureReason, sourceSyncTone } from "@/ui/asset-source-status";
import { buildHistoryCoverage, diagnoseSources, type DataHealthSource } from "@/ui/data-checks-model";
import { DataHealthDiagnostics } from "@/ui/data-health-diagnostics";
import { DataMaintenanceRow } from "@/ui/data-maintenance-row";
import { settlementIssue } from "@/ui/formal-settlement-status";
import { accountHref } from "@/ui/portfolio-navigation";
import { formatShanghaiShortDateTime } from "@/ui/shanghai-date-time";
import { SourceSymbol } from "@/ui/source-symbol";
import { VibeLink } from "@/ui/vibe/vibe-button";
import { VibeEntityLink } from "@/ui/vibe/vibe-entity-link";
import { VibeNotice } from "@/ui/vibe/vibe-notice";

function sourceSummary({ name, source, reasons }: ReturnType<typeof diagnoseSources>[number]) {
  const first = reasons[0];
  if (first.priceSetup) return "观察钱包待估值";
  const reason = first.recovery
    ? source.sync.diagnostic?.category === "restricted" ? "访问受限" : sourceSyncFailureReason(source)
    : sourceSyncTone(source) === "warning" ? "待更新" : first.label;
  return name + " " + (reason.length > 14 ? "需检查" : reason);
}

export function DataChecksSettings({ collection, execution, scheduler, currentDay, history, members, sources }: {
  collection: CollectionStatus | null;
  execution: FormalSettlementExecution | null;
  scheduler: FormalSettlementSchedulerStatus | null;
  currentDay: string;
  history: DailyAssetTrendObservation[];
  members: BookMember[];
  sources: DataHealthSource[];
}) {
  const issues = diagnoseSources(sources);
  const attention = issues.filter(({ source }) => source.lifecycle !== "disconnected");
  const disconnected = issues.length - attention.length;
  const collectionIssue = collection?.state?.error ? "后台采集失败"
    : collection?.health === "stopped" ? "后台采集已中断" : null;
  const authIssue = collection?.state?.sdkAuthorization?.error;
  const summary = attention.length === 1 ? sourceSummary(attention[0])
    : attention.length ? `${attention.length} 个账户需关注`
    : collectionIssue ?? (authIssue ? "长桥授权需检查" : !sources.length ? "暂无账户"
      : disconnected ? `${disconnected} 个账户已断开` : "正常");
  const tone = collectionIssue || authIssue || attention.some(({ reasons }) => reasons.some(r => r.tone === "error"))
    ? "error" : attention.length ? "warning" : undefined;

  return <>
    <DataMaintenanceRow id="source-checks-title" title="账户同步" summary={summary} tone={tone}>
      {issues.length > 0 && <ul className="data-checks__issues" aria-label="需检查的账户">
        {issues.map(({ name, reasons, source }) => {
          const last = source.sync.lastSuccessfulAt;
          return <li key={source.id}>
            <div>
              <div className="data-checks__name">
                <SourceSymbol source={source} />
                <VibeEntityLink href={accountHref(source.id, "/settings?view=data#source-checks-title")}>{name}</VibeEntityLink>
              </div>
              {reasons.map(({ label }) => <p key={label}>{label}</p>)}
              {source.kind !== "manual" && Number.isFinite(Date.parse(last)) &&
                <p>上次同步成功 <time dateTime={last}>{formatShanghaiShortDateTime(last)}</time></p>}
            </div>
            {source.lifecycle === "disconnected" ? (
              <VibeEntityLink href={`/asset-sources/${encodeURIComponent(source.id)}${source.credentialAvailable
                ? "?view=manage#source-danger-heading" : "/reauthorize"}`}>
                恢复连接
              </VibeEntityLink>
            ) : reasons.some(reason => reason.recovery) ? (
              <AssetSourceRecoveryAction source={assetRefreshSource(source)} />
            ) : reasons.some(reason => reason.priceSetup) ? (
              <VibeEntityLink href={`/settings?view=plugins#plugin-${PLUGIN_SERVICES.coinGecko.pluginId}`}>行情设置</VibeEntityLink>
            ) : null}
          </li>;
        })}
      </ul>}
      {collectionIssue && <VibeNotice tone="error">{collectionIssue}，请检查本机采集服务。</VibeNotice>}
      {authIssue && <VibeNotice tone="error">{authIssue}</VibeNotice>}
      <div className="data-maintenance-detail">
        {!sources.length ? <p>还没有账户。</p> :
          !attention.length && !disconnected && <p>{sources.length} 个账户均正常。</p>}
        <VibeLink href="/assets?picker=open" variant="outline" size="compact">全部账户</VibeLink>
      </div>
    </DataMaintenanceRow>
    <DataHealthDiagnostics
      currentDay={currentDay}
      coverage={buildHistoryCoverage(history, sources, members)}
      sources={sources.map(({ id, kind, label, displayName }) => ({ id, kind, label, displayName }))}
      settlementIssue={settlementIssue(execution, collection?.health === "running" ? null : scheduler)}
    />
  </>;
}
