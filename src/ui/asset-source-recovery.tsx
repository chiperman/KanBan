"use client";

import type { WorkbenchSource } from "@/domain/asset-sources";
import { assetSourceDisplayName } from "@/domain/asset-source-display-name";
import { SourceSymbol } from "./source-symbol";
import { usePathname, useSearchParams } from "next/navigation";
import { accountHref } from "./portfolio-navigation";
import type { RefreshableAssetSource } from "@/ui/asset-refresh-coordinator";
import { useAssetRefresh } from "@/ui/asset-refresh-provider";
import { sourceRecoveryAction } from "@/ui/asset-source-status";
import type { AssetRefreshSummary } from "./asset-refresh-summary";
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

export function AssetRefreshIssues({ summary, onSource }: {
  summary: AssetRefreshSummary;
  onSource?(id: string): void;
}) {
  const pathname = usePathname();
  const params = useSearchParams();
  const from = pathname + (params.size ? "?" + params : "");
  return <div className="asset-refresh-issues">
    <ul aria-label="需检查的账户">
      {summary.issues.map(({ source, stamp, stale, failure, reason, valuationIssue, needsFullSync }) => {
        const name = <><SourceSymbol source={source} /><span>{assetSourceDisplayName(source)}</span></>;
        const syncIssue = needsFullSync ? "已单独更新，需同步全部账户" : reason;
        const details = [syncIssue, valuationIssue].filter(Boolean).join("，");
        return <li key={source.id}>
          <div className="asset-refresh-issues__source">
            {onSource ? <VibeButton type="button" variant="text" size="compact" onClick={() => onSource(source.id)}>{name}</VibeButton> :
              <VibeLink variant="text" size="compact" href={accountHref(source.id, from)}>{name}</VibeLink>}
            {details && <p>{details}</p>}
            {stale && !summary.commonTime && <p>{stamp
              ? <>上次更新 <time>{stamp}</time></>
              : "暂无成功记录"}</p>}
          </div>
          {failure && <AssetSourceRecoveryAction emphasis source={failure} />}
        </li>;
      })}
    </ul>
  </div>;
}
