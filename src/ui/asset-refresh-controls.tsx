"use client";

import {
  Popover,
  PopoverClose,
  PopoverContent,
  PopoverTitle,
  PopoverTrigger,
} from "@ui-sdk/react/popover";
import { useMemo } from "react";
import type { WorkbenchSource } from "@/domain/asset-sources";
import { assetRefreshSummary, type OverviewRefreshDetails } from "./asset-refresh-summary";
import { useAssetRefresh } from "@/ui/asset-refresh-provider";
import { AssetRefreshIssues } from "@/ui/asset-source-recovery";
import { sourceRecoveryAction, sourceSyncFailureReason } from "@/ui/asset-source-status";
import { useNarrowViewport } from "@/ui/vibe/use-narrow-viewport";
import { VibeButton, VibeButtonSurface, VibeLink } from "@/ui/vibe/vibe-button";
import { VibeIcon } from "@/ui/vibe/vibe-icon";

function resultLabel(state: "success" | "partial" | "error"): string {
  if (state === "success") return "刷新完成";
  if (state === "partial") return "部分来源刷新失败";
  return "刷新失败";
}

export function AssetGlobalRefreshControl({ sources, currentDay, onSource, hideSourceNames = false, overview }: {
  sources: WorkbenchSource[];
  currentDay: string;
  onSource?(id: string): void;
  hideSourceNames?: boolean;
  overview?: OverviewRefreshDetails;
}) {
  const refresh = useAssetRefresh();
  const narrow = useNarrowViewport();
  const { globalStatus: global } = refresh;
  const pending = global.state === "refreshing";
  const feedback = global.feedback === "manual" && (global.state === "success" || global.state === "partial" || global.state === "error")
    ? resultLabel(global.state) : null;
  const balances = overview?.balances;
  const summary = useMemo(() => assetRefreshSummary(sources, currentDay, refresh.failedSources, balances),
    [sources, currentDay, refresh.failedSources, balances]);
  const { stamp, staleCount, rows, hasIssues, commonTime, individuallyUpdated } = summary;
  if (!rows.length) return null;
  const batchError = global.state === "error" && global.feedback === "manual" && !global.sourceIds?.length;
  const label = pending ? "同步中…" : batchError ? "刷新未完成" : staleCount ? `${staleCount} 个待更新` :
    hasIssues ? "数据明细" : stamp ? null : "同步详情";
  const detailsLabel = batchError ? "查看刷新失败详情" : staleCount ? `查看 ${staleCount} 个待更新来源` :
    hasIssues ? "查看资产数据明细" : "查看资产同步详情";
  const refreshAll = () => void refresh.request({ reason: "manual-global" });
  const canRetry = refresh.canRefresh && (batchError || summary.needsBatch);
  const title = batchError ? "刷新未完成" : individuallyUpdated ? "待同步全部来源" :
    staleCount ? "沿用上次余额" : hasIssues ? "数据明细" : "同步详情";
  const status = individuallyUpdated
    ? `${individuallyUpdated} 个来源已单独更新，比较变动需同步全部来源。`
    : commonTime ? `${staleCount} 个来源沿用${commonTime} 的余额。`
    : `${staleCount} 个来源尚未更新，保留上次可用余额。`;

  return <div aria-label="资产刷新" className="asset-refresh-controls"
    data-refresh-state={pending ? "pending" : global.state} role="group">
    <Popover openOnHover delay={180} closeDelay={160}>
      <PopoverTrigger aria-label={detailsLabel} aria-description={stamp ? "最近更新于" + stamp : undefined} render={
        <VibeButtonSurface className="asset-refresh-issue-icon" variant="text" size="compact">
          {stamp && <time>{!label && "更新于 "}{stamp}</time>}
          {stamp && label && <span aria-hidden="true">·</span>}
          {label && <span>{label}</span>}
          <VibeIcon name="chevron" still />
        </VibeButtonSurface>
      } />
      {refresh.canRefresh && <VibeButton
        aria-busy={pending} aria-label="立即刷新资产" className="asset-refresh-button"
        disabled={pending} onClick={refreshAll}
        type="button" title="刷新全部已连接的自动来源" variant="text" shape="square" size="compact"
      ><VibeIcon name="refresh" className="asset-refresh-icon" still={pending} /></VibeButton>}
      <span className="asset-refresh-announcement" role="status">{pending ? "刷新中" : feedback}</span>
      <PopoverContent align="start" className="asset-refresh-popover" collisionPadding={12}
        anchor={overview ? "#overview-balance" : undefined} alignOffset={overview && !narrow ? 96 : 0}
        side={narrow ? "top" : "bottom"} sideOffset={8}>
        <header className="asset-refresh-popover__heading">
          <PopoverTitle>{title}</PopoverTitle>
          <PopoverClose aria-label="关闭同步详情" render={<VibeButtonSurface shape="square" size="compact" variant="text">
            <VibeIcon name="close" />
          </VibeButtonSurface>} />
        </header>
        {batchError && <p>{global.message}。保留已有资产数据。</p>}
        {hideSourceNames ? <p>{staleCount || rows.length} 个来源，详情已隐藏。</p> : <>
          {staleCount > 0 && <p>{status}</p>}
          <AssetRefreshIssues summary={summary} currency={overview?.currency} onSource={onSource} />
        </>}
        <footer className="asset-refresh-popover__footer">
          {overview?.awaitingUpdate && canRetry && !batchError
            ? <span>更新后显示变动</span>
            : <VibeLink href="/settings?view=data#source-checks-title" variant="text" size="compact">检查资产来源</VibeLink>}
          {canRetry && <VibeButton type="button" size="compact" variant="primary"
            disabled={pending} aria-busy={pending} onClick={refreshAll} title="刷新全部已连接的自动来源">
            {pending ? "同步中…" : "重新同步"}
          </VibeButton>}
        </footer>
      </PopoverContent>
    </Popover>
  </div>;
}

export function AssetSourceRefreshButton({
  sourceId,
  sourceName,
}: {
  sourceId: string;
  sourceName: string;
}) {
  const refresh = useAssetRefresh();
  const current = refresh.sourceStatus(sourceId);
  const failed = refresh.failedSources.find(item => item.id === sourceId);
  const canRetry = failed !== undefined && sourceRecoveryAction(failed).href === undefined;
  const pending = current.state === "refreshing";
  const terminal = current.feedback === "manual" &&
    (current.state === "success" || current.state === "partial" ||
      current.state === "error");
  const state = pending ? "pending" : terminal ? current.state : "idle";

  return (
    <div className="asset-source-refresh-control" data-refresh-state={state}>
      <VibeButton
        aria-busy={pending}
        aria-label={`刷新 ${sourceName}`}
        className="asset-refresh-button asset-source-refresh-button"
        disabled={pending}
        onClick={() => void refresh.request({ reason: "manual-source", sourceId })}
        type="button"
        title={`仅刷新 ${sourceName}`}
        variant="outline"
      >
        <VibeIcon name="refresh" className="asset-refresh-icon" still={pending} />
        <span>{pending ? "刷新中…" : canRetry ? "重试刷新" : "刷新"}</span>
      </VibeButton>
      {terminal ? (
        <span
          className="asset-source-refresh-feedback"
          data-refresh-state={state}
          data-testid={`asset-source-refresh-status-${sourceId}`}
          role="status"
        >
          {current.state === "error" && failed?.sync?.error != null
            ? `同步失败：${sourceSyncFailureReason(failed)}`
            : current.state === "error"
              ? current.message
              : resultLabel(current.state as "success" | "partial")}
        </span>
      ) : null}
    </div>
  );
}
