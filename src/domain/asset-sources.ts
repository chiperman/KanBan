import type { AssetSourceKind } from "@/domain/asset-source-kinds";
import type { InvestmentBookId } from "@/domain/source-investment-book";
import type { AssetPermission, AssetSnapshot, ManualAssetClass } from "@/domain/assets";
import type { AssetSourceSyncState } from "@/domain/asset-sync";

/** 外部资产来源的持久化摘要；凭证正文永不进入这个接口。 */
export interface AssetSourceSummary {
  id: string;
  kind: AssetSourceKind;
  /** 持久化业务归属；null 为未归属。缺省仅供旧来源迁移，不依赖插件安装状态。 */
  investmentBookId?: InvestmentBookId | null;
  label: string;
  /** 所有者设置的可选展示名；缺省时使用平台默认名称。 */
  displayName?: string;
  accountId: string;
  permissions: AssetPermission[];
  /** 断开来源可不再持有任何凭证引用；连接来源必须为非空引用。 */
  credentialReference: string | null;
  snapshot: AssetSnapshot;
  sync: AssetSourceSyncState;
  /** 原生币默认关注，取消后记录其链标识。 */
  ignoredAssetKeys?: string[];
  /** 用户明确关注的合约资产，按链和合约地址区分。 */
  includedAssetKeys?: string[];
  /** 手工来源创建后尚未添加首条数据时为 false；不得将占位快照计入资产。 */
  hasManualRecord?: boolean;
  /** 手工来源在资产类别分布中的归类；旧数据缺省为待分类。 */
  manualAssetClass?: ManualAssetClass;
  /** 旧数据缺省为 connected；断开后仅保留历史身份与快照。 */
  lifecycle?: "connected" | "disconnected";
}

export type WorkbenchSource = Omit<AssetSourceSummary, "credentialReference" | "permissions">;
export type SourceConnection = Pick<AssetSourceSummary, "id" | "kind" | "accountId" | "credentialReference" | "lifecycle">;

export function findAssetAccount(connections: readonly SourceConnection[], kind: AssetSourceKind, accountId: string) {
  return connections.find(connection => connection.kind === kind && connection.accountId === accountId);
}

export function connectedAccountCounts(connections: readonly SourceConnection[]): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const connection of connections) {
    if (!isRefreshableAssetSource(connection)) continue;
    counts[connection.kind] = (counts[connection.kind] ?? 0) + 1;
  }
  return counts;
}

export function matchesSourceConnection(
  current: SourceConnection,
  expected: SourceConnection,
): boolean {
  return current.lifecycle !== "disconnected" &&
    current.id === expected.id && current.kind === expected.kind &&
    current.accountId === expected.accountId && current.credentialReference === expected.credentialReference;
}

export function hasSourceCredential(source: { credentialReference?: string | null }): boolean {
  return Boolean(source.credentialReference?.trim());
}

export function isRefreshableAssetSource(source: {
  kind: string;
  lifecycle?: AssetSourceSummary["lifecycle"];
  credentialReference?: string | null;
  credentialAvailable?: boolean;
}): boolean {
  return source.kind !== "manual" && source.lifecycle !== "disconnected" &&
    (source.credentialAvailable ?? hasSourceCredential(source));
}
