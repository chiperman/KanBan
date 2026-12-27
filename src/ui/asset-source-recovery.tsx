"use client";

import type { WorkbenchSource } from "@/domain/asset-sources";
import { assetSourceDisplayName } from "@/domain/asset-source-display-name";
import { SourceSymbol } from "./source-symbol";
import { usePathname, useSearchParams } from "next/navigation";
import { accountHref } from "./portfolio-navigation";
import type { RefreshableAssetSource } from "@/ui/asset-refresh-coordinator";
import { useAssetRefresh } from "@/ui/asset-refresh-provider";
import { sourceRecoveryAction } from "@/ui/asset-source-status";
import { currencySymbols, formatAssetAmount } from "./asset-price-display";
import type { AssetRefreshSummary } from "./asset-refresh-summary";
import type { ReportingCurrency } from "@/domain/valuation";
import { VibeMetric } from "./vibe/vibe-data-instrument";
import { VibeButton, VibeLink } from "@/ui/vibe/vibe-button";

export function AssetSourceRecoveryAction({ source, emphasis = false, hideManageLink = false }: {
  source: RefreshableAssetSource;
  emphasis?: boolean;
  hideManageLink?: boolean;
}) {
  const refresh = useAssetRefresh();
  const current = refresh.failedSources.find(item => item.id === source.id) ?? source;
  const action = sourceRecoveryAction(current);
  if (hideManageLink && action.href === `/asset-sources/${encodeURIComponent(source.id)}?view=manage`) return null;
  if (action.href) return <VibeLink href={action.href} variant={emphasis ? "outline" : "text"} size="compact">{action.label}</VibeLink>;
  const pending = refresh.sourceStatus(source.id).state === "refreshing";
  return <VibeButton
    aria-label={`重试刷新 ${source.displayName ?? source.id}`}
    aria-busy={pending}
    disabled={pending}
    onClick={() => void refresh.request({ reason: "manual-source", sourceId: source.id })}
    type="button" variant={emphasis ? "outline" : "text"} size="compact"
  >{pending ? "重试中…" : action.label}</VibeButton>;
}

export function AssetRefreshIssues({ summary, currency, onSource }: {
  summary: AssetRefreshSummary;
  currency?: ReportingCurrency;
  onSource?(id: string): void;
}) {
  const pathname = usePathname();
  const params = useSearchParams();
  const from = pathname + (params.size ? "?" + params : "");
  return <div className="asset-refresh-issues">
    <ul aria-label={summary.hasIssues ? "需检查的资产来源" : "来源同步时间"}>
      {summary.rows.map(({ source, stamp, stale, failure, reason, balance, needsFullSync }) => {
        const name = <><SourceSymbol source={source} /><span>{assetSourceDisplayName(source)}</span></>;
        const mixed = summary.individuallyUpdated > 0 && summary.individuallyUpdated < summary.staleCount;
        const details = [reason, balance?.valuationIssue, mixed && needsFullSync && "已单独更新"].filter(Boolean).join("，");
        const showTime = !stale || !summary.commonTime || mixed;
        const withBalance = summary.hasIssues && currency && balance;
        return <li key={source.id}>
          <div className="asset-refresh-issues__source">
            {onSource ? <VibeButton type="button" variant="text" size="compact" onClick={() => onSource(source.id)}>{name}</VibeButton> :
              <VibeLink variant="text" size="compact" href={accountHref(source.id, from)}>{name}</VibeLink>}
            {details && <p>{details}</p>}
            {stale && showTime && (withBalance || failure) &&
              <p>{stamp ? <time>{stamp}</time> : "暂无成功记录"}</p>}
          </div>
          <div className="asset-refresh-issues__value">
            {withBalance
              ? balance.amount !== null && <VibeMetric unit={currency} currencySymbol={currencySymbols[currency]}
                  value={formatAssetAmount(balance.amount)} />
              : !failure && showTime && <time>{stamp ?? "暂无记录"}</time>}
            {failure && <AssetSourceRecoveryAction emphasis source={failure} />}
          </div>
        </li>;
      })}
    </ul>
  </div>;
}
