import type { AssetSourceKind } from "@/domain/asset-source-kinds";
import type { InvestmentBookId } from "@/domain/source-investment-book";
import type { AssetPermission, AssetSnapshot, ManualAssetClass } from "@/domain/assets";
import type { AssetSourceSyncState } from "@/domain/asset-sync";

/** 外部资产来源的持久化摘要；凭证正文永不进入这个接口。 */
export interface AssetSourceSummary {
  portfolio?: import("./account-portfolio").AccountPortfolio;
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
  /** 所有者按 EVM chain ID + 原生币或合约资产标识明确忽略的来源资产。 */
  ignoredAssetKeys?: string[];
  /** 所有者确认属于投资资产、即使暂时缺价也应正常展示的 EVM 资产标识。 */
  includedAssetKeys?: string[];
  /** 手工来源创建后尚未添加首条数据时为 false；不得将占位快照计入资产。 */
  hasManualRecord?: boolean;
  /** 手工来源在资产类别分布中的归类；旧数据缺省为待分类。 */
  manualAssetClass?: ManualAssetClass;
  /** 缺省为 connected；disconnected 表示自动来源断开或手工账户停用。 */
  lifecycle?: "connected" | "disconnected";
}

export type WorkbenchSource = Omit<AssetSourceSummary, "credentialReference" | "permissions">;
type SourceIdentity = Pick<AssetSourceSummary, "id" | "kind" | "accountId">;
export type SourceConnection = SourceIdentity & Pick<AssetSourceSummary, "credentialReference" | "lifecycle">;

export function matchesSourceIdentity(current: SourceIdentity, expected: SourceIdentity): boolean {
  return current.id === expected.id && current.kind === expected.kind && current.accountId === expected.accountId;
}

export function matchesSourceConnection(
  current: SourceConnection,
  expected: SourceConnection,
): boolean {
  return current.lifecycle !== "disconnected" && matchesSourceIdentity(current, expected) &&
    current.credentialReference === expected.credentialReference;
}

export function hasPortfolioSnapshot(source: Pick<AssetSourceSummary, "lifecycle" | "snapshot">): boolean {
  return source.lifecycle !== "disconnected" || source.snapshot.coverage?.historyOnly !== true;
}

export function isManualAssetSourcePaused(source: { kind: string; lifecycle?: string }): boolean {
  return source.kind === "manual" && source.lifecycle === "disconnected";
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

/** 持仓图表和行情流都必须核对当前长桥来源的授权。 */
export function canReadLongbridgeQuotes(source: AssetSourceSummary): boolean {
  return source.kind === "longbridge" && isRefreshableAssetSource(source) && source.permissions.includes("market-data");
}
