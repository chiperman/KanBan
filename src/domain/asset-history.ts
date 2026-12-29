import type { AssetExchangeRate } from "@/domain/assets";

export function compareObservationTimes(left: string, right: string) {
  return Date.parse(left) - Date.parse(right);
}

export interface DailyAssetSourceSnapshot {
  historyBasis?: CryptoHistoryBasis;
  sourceId: string;
  label: string;
  kind: string;
  capturedAt: string;
  complete: boolean;
  /** 旧记录可能缺省；读取时按 complete 安全回退。 */
  status?: "complete" | "incomplete" | "expired";
  /** 旧记录可缺少 HKD；新观测始终写入三种计价货币。 */
  total: Record<"USD" | "CNY", string | null> & {
    HKD?: string | null;
  };
  /**
   * 按资产来源类别分配的趋势金额；历史来源总额按同一规则回填，
   * 不代表其中每项持仓均有独立历史。
   */
  assetClassTotals?: Record<AssetTrendClass, DailyAssetClassTotal>;
}

export type CryptoHistoryBasis = "official" | "reconciled" | "reconstructed" | "estimated";
export type CryptoHistoryEvidence = {
  basis: CryptoHistoryBasis;
  reference: string;
  reportedUsd?: string;
};
export type CryptoHistoryProof = CryptoHistoryEvidence & {
  account: string;
  prior?: (CryptoHistoryEvidence & { usd: string })[];
};

// 单一来源的日末证据。保留原采集，只有已确认范围的分项齐全才能合计。
export interface ImportedAssetSourceHistoryObservation {
  cryptoHistory?: CryptoHistoryProof;
  day: string;
  sourceId: string;
  label: string;
  kind: string;
  capturedAt: string;
  complete: boolean;
  status?: "complete" | "incomplete" | "expired";
  total: Record<"USD" | "CNY", string | null> & {
    HKD?: string | null;
  };
}

export type AssetTrendClass = "securities" | "crypto";

export interface DailyAssetClassTotal {
  complete: boolean;
  status?: "complete" | "incomplete" | "expired";
  total: Record<"USD" | "CNY", string | null> & {
    HKD?: string | null;
  };
}

interface DailyAssetObservation {
  day: string;
  capturedAt: string;
  /** 用于本次三币种折算的原始汇率观察；旧记录可缺省。 */
  exchangeRates?: AssetExchangeRate[];
  /** 观测时应覆盖的来源；旧记录缺省时不能仅凭已出现的分量认定完整。 */
  sourceScope?: string[];
  complete: boolean;
  /** 旧记录可能缺省；读取时按 complete 安全回退。 */
  status?: "complete" | "incomplete" | "expired";
  /** 旧记录可缺少 HKD；新观测始终写入三种计价货币。 */
  total: Record<"USD" | "CNY", string | null> & {
    HKD?: string | null;
  };
  sources: DailyAssetSourceSnapshot[];
}

/** Asia/Shanghai 自然日内首次成功同步形成的不可改写基准。 */
export interface DailyAssetBaseline extends DailyAssetObservation {}

/** 每个上海自然日的最佳已有资产价值观测；同日成功刷新可以更新。 */
export interface DailyAssetTrendObservation extends DailyAssetObservation {}

/** 旧接口名称只指日初基准，避免调用方混用两类每日记录。 */
export type DailyAssetSnapshot = DailyAssetBaseline;
