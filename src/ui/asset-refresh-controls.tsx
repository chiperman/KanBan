"use client";

import {
  Popover,
  PopoverClose,
  PopoverContent,
  PopoverTitle,
  PopoverTrigger,
} from "@ui-sdk/react/popover";
import { useLayoutEffect, useMemo, useRef } from "react";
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
  if (state === "partial") return "部分账户刷新失败";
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
  const valuationIssues = overview?.valuationIssues;
  const summary = useMemo(() => assetRefreshSummary(sources, currentDay, refresh.failedSources, valuationIssues),
    [sources, currentDay, refresh.failedSources, valuationIssues]);
  const { stamp, staleCount, issues, hasAutomatic, commonTime } = summary;
  const batchError = global.state === "error" && global.feedback === "manual" && !global.sourceIds?.length;
  const showDetails = batchError || issues.length > 0;
  const refreshButton = useRef<HTMLButtonElement>(null);
  const focusedControl = useRef<HTMLElement | null>(null);
  useLayoutEffect(() => {
    // 重试时按钮会暂时禁用，恢复成功后整行可能消失。用户已移到别处时不抢焦点。
    const previous = focusedControl.current;
    if (pending || !previous || document.activeElement !== document.body) return;
    (previous.isConnected ? previous : refreshButton.current)?.focus({ preventScroll: true });
  }, [pending, showDetails, issues]);
  if (!hasAutomatic && !issues.length) return null;

  const allStale = staleCount === issues.length;
  const label = batchError ? "刷新未完成" : `${issues.length} 个${allStale ? "待更新" : "需检查"}`;
  const title = batchError ? "刷新未完成" : allStale ? "待更新账户" : "需检查的账户";
  const refreshAll = () => void refresh.request({ reason: "manual-global" });
  const canRetry = refresh.canRefresh && (batchError || summary.needsBatch);
  const showFooter = canRetry || batchError || hideSourceNames || issues.some(row => !row.failure);

  return <div aria-label="资产刷新" className="asset-refresh-controls"
    onFocusCapture={event => { focusedControl.current = event.target; }}
    onBlurCapture={event => {
      if (event.relatedTarget || !event.target.matches(":disabled")) focusedControl.current = null;
    }}
    data-refresh-state={pending ? "pending" : global.state} role="group">
    {showDetails ? <Popover>
      <PopoverTrigger aria-label={batchError ? "查看刷新失败详情" : `查看 ${label}账户`}
        aria-description={stamp ? "最近更新于" + stamp : undefined} render={
        <VibeButtonSurface className="asset-refresh-issue-icon" variant="text" size="compact">
          {stamp && <><time>{stamp}</time><span aria-hidden="true">·</span></>}
          <span>{pending ? "同步中…" : label}</span>
          <VibeIcon name="chevron" still />
        </VibeButtonSurface>
      } />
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
        {issues.length > 0 && (hideSourceNames ? <p>{issues.length} 个账户，详情已隐藏。</p> : <>
          {commonTime && <p>沿用<time>{commonTime}</time>的数据</p>}
          <AssetRefreshIssues summary={summary} onSource={onSource} />
        </>)}
        {showFooter && <footer className="asset-refresh-popover__footer">
          {overview?.awaitingUpdate && canRetry && !batchError
            ? <span>更新后显示变动</span>
            : <VibeLink href="/settings?view=data#source-checks-title" variant="text" size="compact">检查账户</VibeLink>}
          {canRetry && <VibeButton type="button" size="compact" variant="primary"
            disabled={pending} aria-busy={pending} onClick={refreshAll} hint="刷新全部已连接的自动账户">
            {pending ? "同步中…" : "重新同步"}
          </VibeButton>}
        </footer>}
      </PopoverContent>
    </Popover> : <span className="asset-refresh-stamp">
      {pending ? "同步中…" : stamp ? <time>更新于 {stamp}</time> : "暂无同步记录"}
    </span>}
    {refresh.canRefresh && <VibeButton
      ref={refreshButton} aria-busy={pending} aria-label="立即刷新资产" className="asset-refresh-button"
      disabled={pending} onClick={refreshAll}
      type="button" hint="刷新资产" variant="text" shape="square" size="compact"
    ><VibeIcon name="refresh" className="asset-refresh-icon" still={pending} /></VibeButton>}
    <span className="asset-refresh-announcement" role="status">{pending ? "刷新中" : feedback}</span>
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
        hint={`仅刷新 ${sourceName}`}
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
