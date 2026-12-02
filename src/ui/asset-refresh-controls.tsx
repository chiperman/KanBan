"use client";

import {
  Popover,
  PopoverClose,
  PopoverContent,
  PopoverTitle,
  PopoverTrigger,
} from "@ui-sdk/react/popover";
import { useLayoutEffect, useRef, useState } from "react";
import { useAssetRefresh } from "@/ui/asset-refresh-provider";
import { AssetRefreshIssues } from "@/ui/asset-source-recovery";
import { sourceRecoveryAction, sourceSyncFailureReason } from "@/ui/asset-source-status";
import { useNarrowViewport } from "@/ui/vibe/use-narrow-viewport";
import { VibeButton, VibeButtonSurface, VibeLink } from "@/ui/vibe/vibe-button";
import { VibeStatusTag } from "@/ui/vibe/vibe-data-instrument";
import { VibeIcon } from "@/ui/vibe/vibe-icon";

function resultLabel(state: "success" | "partial" | "error"): string {
  if (state === "success") return "刷新完成";
  if (state === "partial") return "部分来源刷新失败";
  return "刷新失败";
}

function AssetRefreshIcon({ className }: { className: string }) {
  return (
    <svg
      aria-hidden="true"
      className={`asset-refresh-icon ${className}`}
      fill="none"
      focusable="false"
      stroke="currentColor"
      strokeLinecap="round"
      strokeLinejoin="round"
      strokeWidth="1.6"
      viewBox="0 0 24 24"
    >
      <path d="M20 11a8 8 0 1 0-2.3 5.7M20 5v6h-6" />
    </svg>
  );
}

export function AssetGlobalRefreshControl({
  hideSourceNames = false,
}: {
  hideSourceNames?: boolean;
}) {
  const refresh = useAssetRefresh();
  const narrow = useNarrowViewport();
  const [showIssues, setShowIssues] = useState(false);
  const refreshButtonRef = useRef<HTMLButtonElement>(null);
  const closeButtonRef = useRef<HTMLButtonElement>(null);

  const global = refresh.globalStatus;
  const failed = refresh.failedSources;
  const pending = global.state === "refreshing";
  const terminal = global.state === "success" || global.state === "partial" || global.state === "error"
    ? resultLabel(global.state)
    : null;
  const showStatus = global.feedback === "manual" && terminal !== null;
  const batchError = showStatus && global.state === "error" && failed.length === 0;
  const hasSourceIssues = failed.length > 0;
  const hasDetails = hasSourceIssues || batchError;
  const showDetails = hasDetails || showIssues;
  const issueCount = `${failed.length} 个来源未更新`;
  const detailsLabel = batchError ? "查看刷新失败详情" : hasSourceIssues
    ? `查看 ${issueCount}` : "查看资产同步详情";
  const detailsTitle = batchError ? "刷新失败" : "未更新的来源";
  const details = hasSourceIssues ? <AssetRefreshIssues hideSourceNames={hideSourceNames} /> : batchError ? (
    <>
      <p>{global.message}。保留已有资产数据。</p>
      <VibeLink href="/settings?view=data#source-checks-title" variant="text">检查资产来源</VibeLink>
    </>
  ) : <p role="status">当前没有未更新的来源。</p>;

  useLayoutEffect(() => {
    if (showIssues && !hasDetails && document.activeElement === document.body) {
      closeButtonRef.current?.focus();
    }
  }, [hasDetails, showIssues]);

  if (!refresh.canRefresh && !showDetails) return null;

  return (
    <div
      aria-label="资产刷新"
      className="asset-refresh-controls"
      data-refresh-state={pending ? "pending" : global.state}
      role="group"
    >
      <Popover open={showIssues} onOpenChange={setShowIssues}>
        {showDetails ? (
          <PopoverTrigger
            aria-label={detailsLabel}
            title={hasDetails ? batchError ? detailsTitle : issueCount : "资产同步详情"}
            render={
              <VibeButtonSurface
                className="asset-refresh-issue-icon"
                data-unresolved={hasDetails || undefined}
                shape="square"
                variant="text"
              >
                <VibeIcon name="database" />
              </VibeButtonSurface>
            }
          />
        ) : null}
        {refresh.canRefresh ? <VibeButton
          aria-busy={pending}
          aria-label="立即刷新资产"
          className="asset-refresh-button"
          disabled={pending}
          onClick={() => void refresh.request({ reason: "manual-global" })}
          ref={refreshButtonRef}
          type="button"
          title="刷新全部已连接的自动来源"
          variant="outline"
        >
          <AssetRefreshIcon className="asset-global-refresh-icon" />
          <span>{pending ? "刷新中…" : "刷新资产"}</span>
        </VibeButton> : null}
        {showStatus && !showDetails ? (
          <VibeStatusTag
            className="asset-refresh-status is-visible"
            data-testid="asset-refresh-status"
            role="status"
            tone={global.state === "success" ? "success" : "error"}
          >
            {terminal}
          </VibeStatusTag>
        ) : null}
        <span className="asset-refresh-announcement" role="status">
          {showStatus && hasDetails ? batchError ? terminal : issueCount : null}
        </span>
        <PopoverContent
          align="end"
          className="asset-refresh-popover"
          collisionPadding={12}
          finalFocus={hasDetails ? undefined : () => refreshButtonRef.current}
          initialFocus="[data-slot=popover-close]"
          side={narrow ? "top" : "bottom"}
          sideOffset={8}
        >
          <header className="asset-refresh-popover__heading">
            <PopoverTitle>{detailsTitle}</PopoverTitle>
            <PopoverClose
              aria-label="关闭同步详情"
              ref={closeButtonRef}
              render={
                <VibeButtonSurface shape="square" size="compact" variant="text">
                  <VibeIcon name="close" />
                </VibeButtonSurface>
              }
            />
          </header>
          <div className="asset-refresh-popover__body">{details}</div>
        </PopoverContent>
      </Popover>
    </div>
  );
}

export function AssetSourceRefreshButton({
  disabled = false,
  onDisabledClick,
  sourceId,
  sourceName,
}: {
  disabled?: boolean;
  onDisabledClick?: () => void;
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
        data-demo-disabled={disabled && onDisabledClick ? "true" : undefined}
        disabled={pending || (disabled && !onDisabledClick)}
        onClick={() => {
          if (disabled) {
            onDisabledClick?.();
            return;
          }
          void refresh.request({ reason: "manual-source", sourceId });
        }}
        type="button"
        title={`仅刷新 ${sourceName}`}
        variant="outline"
      >
        <AssetRefreshIcon className="asset-source-refresh-icon" />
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
            ? `同步失败：${sourceSyncFailureReason(failed.sync)}`
            : current.state === "error"
              ? current.message
              : resultLabel(current.state as "success" | "partial")}
        </span>
      ) : null}
    </div>
  );
}
