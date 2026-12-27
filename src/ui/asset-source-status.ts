import { unavailableSourceMessage } from "@/domain/asset-source-kinds";
import type { AssetSourceSummary, AssetSourceSyncState } from "@/server/ports";
import { formatShanghaiDateTime } from "@/ui/shanghai-date-time";

type SourceWithSync = {
  sync: Pick<AssetSourceSyncState, "status" | "lastSuccessfulAt" | "error" | "diagnostic">;
  kind: string;
  lifecycle?: "connected" | "disconnected";
};

export function sourceSyncFailureReason(source: {
  kind: string;
  sync?: Pick<AssetSourceSyncState, "diagnostic">;
}): string {
  switch (source.sync?.diagnostic?.category) {
    case "network": return "网络连接异常";
    case "timeout": return "请求超时";
    case "rate-limit": return "请求过于频繁，请稍后重试";
    case "server": return "来源服务暂时不可用";
    case "authentication": return "授权不可用";
    case "permission": return "只读权限不足";
    case "restricted": return "来源访问受限";
    case "cancelled": return "同步已取消";
    case "invalid-response": return "来源返回的数据无法识别";
    case "plugin-unavailable": return unavailableSourceMessage(source.kind);
    case "unknown":
    case undefined: return "原因尚未确认";
  }
}

export function sourceRecoveryAction(source: {
  id: string;
  kind: string;
  lifecycle?: "connected" | "disconnected";
  credentialAvailable?: boolean;
  sync?: Pick<AssetSourceSyncState, "diagnostic">;
}): { label: string; href?: string } {
  if (source.kind === "plugin:tzzb") return { label: "同花顺连接", href: "/asset-sources/tzzb?from=assets" };
  const manage = `/asset-sources/${encodeURIComponent(source.id)}?view=manage`;
  const diagnostic = source.sync?.diagnostic;
  if (source.kind === "manual" || source.lifecycle === "disconnected" || source.credentialAvailable === false) {
    return { label: "来源管理", href: manage };
  }
  if (diagnostic?.category === "plugin-unavailable") {
    return { label: "插件市场", href: "/settings?view=plugins" };
  }
  if (diagnostic?.stage !== "persist" &&
      (diagnostic?.category === "authentication" || diagnostic?.category === "permission")) {
    if (source.kind.startsWith("evm-watch-")) return { label: "来源管理", href: manage };
    if (source.kind === "longbridge" && diagnostic.transport === "cli") {
      return { label: "连接设置", href: `${manage}#source-connection-heading` };
    }
    return { label: "连接设置", href: `/asset-sources/${encodeURIComponent(source.id)}/reauthorize` };
  }
  if (diagnostic?.retryable && ["network", "timeout", "rate-limit", "server"].includes(diagnostic.category)) {
    return { label: "重试" };
  }
  return { label: "来源管理", href: manage };
}

export function sourceSummaryStatus(source: Pick<AssetSourceSummary, "kind" | "lifecycle" | "hasManualRecord" | "sync">) {
  if (source.lifecycle === "disconnected") return { label: "已断开", tone: "muted" as const };
  if (source.kind === "manual") return source.hasManualRecord === false
    ? { label: "待记录", tone: "warning" as const }
    : { label: "手工记录", tone: "muted" as const };
  const tone = sourceSyncTone(source);
  if (tone) return { label: tone === "error" ? "同步失败" : "待更新", tone };
  return { label: "已连接", tone: "success" as const };
}

export type SourceSyncStatus = {
  label: string;
  tone: "error" | "warning";
};

export function sourceSyncTone(source: SourceWithSync): SourceSyncStatus["tone"] | null {
  if (source.kind === "manual" || source.lifecycle === "disconnected") return null;
  if (source.sync.error !== null) return "error";
  return source.sync.status === "expired" ? "warning" : null;
}

export function sourceSyncStatus(
  source: SourceWithSync,
): SourceSyncStatus | null {
  const tone = sourceSyncTone(source);
  if (!tone) return null;
  const retained = Number.isFinite(Date.parse(source.sync.lastSuccessfulAt))
    ? `当前显示 ${formatShanghaiDateTime(source.sync.lastSuccessfulAt)} 的资产数据`
    : "保留已有资产数据，最近成功时间未知";
  const label = tone === "error" ? `同步失败：${sourceSyncFailureReason(source)}。${retained}` : `资产待更新，${retained}`;
  return { label, tone };
}
