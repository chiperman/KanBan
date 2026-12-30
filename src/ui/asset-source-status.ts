import { unavailableSourceMessage } from "@/domain/asset-source-kinds";
import type { AssetSourceSummary, AssetSourceSyncState } from "@/server/ports";
import { tzzbIssueFromDiagnosticCode, tzzbRetryable, type TzzbIssue } from "@/shared/tzzb-preview";
import { formatShanghaiDateTime } from "@/ui/shanghai-date-time";

type SourceWithSync = {
  sync: Pick<AssetSourceSyncState, "status" | "lastSuccessfulAt" | "error" | "diagnostic">;
  kind: string;
  lifecycle?: "connected" | "disconnected";
};

const tzzbReasons: Record<TzzbIssue, string> = {
  consent: "连接设置已变化，请刷新后重新确认",
  cancelled: "同花顺授权已取消",
  expired: "同花顺授权入口已过期",
  account: "无法唯一识别华林普通账户",
  incomplete: "同花顺未返回可确认的账本总额、同步时间或持仓列表",
  revoke: "未能确认同花顺授权已撤销",
  revokeLocal: "未能确认同花顺端的撤销结果",
  storage: "本机加密凭证不可用",
  reauthorize: "同花顺只读授权已失效，需要重新授权",
  mismatch: "同花顺账户身份与已绑定账户不符",
  otherAccount: "未匹配原来的华林证券账户",
  older: "同花顺返回了早于上次的数据",
  stale: "同花顺账本仍是前一交易日或更早的数据",
  holdingMismatch: "同花顺持仓明细与总市值不一致，明细未通过核对",
  network: "网络连接异常",
  timeout: "同花顺请求超时",
  busy: "另一个窗口正在处理同花顺连接",
  connection: "未能确认同花顺只读授权或完成查询",
};

function tzzbIssue(source: { kind: string; sync?: Pick<AssetSourceSyncState, "diagnostic"> }) {
  return source.kind === "plugin:tzzb"
    ? tzzbIssueFromDiagnosticCode(source.sync?.diagnostic?.code) : null;
}

export function sourceSyncFailureReason(source: {
  kind: string;
  sync?: Pick<AssetSourceSyncState, "diagnostic">;
}): string {
  const issue = tzzbIssue(source);
  if (issue) return tzzbReasons[issue];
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
  if (source.kind === "plugin:tzzb") {
    const issue = tzzbIssue(source);
    return issue === "reauthorize" || issue === "mismatch"
      ? { label: "重新授权", href: "/asset-sources/tzzb?from=assets" }
      : { label: issue && tzzbRetryable(issue) ? "查看并重试" : "查看同花顺连接",
        href: "/asset-sources/tzzb?from=assets" };
  }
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
    if (source.kind === "longbridge") {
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
  const issue = tzzbIssue(source);
  if (issue === "holdingMismatch") return { label: "持仓待核对", tone: "warning" as const };
  if (issue === "reauthorize" || issue === "mismatch") return { label: "授权失效", tone: "error" as const };
  if (issue === "stale") return { label: "待更新", tone: "warning" as const };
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
  const issue = tzzbIssue(source);
  if (issue === "holdingMismatch" || issue === "stale") return "warning";
  if (source.sync.error !== null) return "error";
  return source.sync.status === "expired" ? "warning" : null;
}

export function sourceSyncStatus(
  source: SourceWithSync,
): SourceSyncStatus | null {
  const tone = sourceSyncTone(source);
  if (!tone) return null;
  const issue = tzzbIssue(source);
  const retained = Number.isFinite(Date.parse(source.sync.lastSuccessfulAt))
    ? `当前显示 ${formatShanghaiDateTime(source.sync.lastSuccessfulAt)} 的资产数据`
    : "保留已有资产数据，最近成功时间未知";
  const reason = sourceSyncFailureReason(source);
  const label = issue === "reauthorize" || issue === "mismatch"
    ? `授权失效：${reason}。${retained}`
    : issue === "holdingMismatch"
      ? `持仓明细待核对：${reason}。${retained}`
      : issue === "stale"
        ? `资产待更新：${reason}。${retained}`
      : tone === "error" ? `同步失败：${reason}。${retained}` : `资产待更新，${retained}`;
  return { label, tone };
}
