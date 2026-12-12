import type { SourceInvestmentHistory } from "@/domain/source-investment-history";
import type {
  SourceInvestmentRecord,
  SourceInvestmentRecordInput,
} from "@/domain/source-investment-records";
import type { DailyAssetTrendObservation } from "./history";
import type { AssetSourceSummary, ManualAssetRecord } from "./sources";

export interface AssetSourceDetailQuery {
  sourceId: string;
  includeHistory?: boolean;
  from?: string;
  to?: string;
}

export interface AssetSourceDetailResult {
  sources: AssetSourceSummary[];
  manualRecords: ManualAssetRecord[];
  /** 手工余额从区间前沿用时，包含该记录日的观测，供历史折算使用。 */
  history: DailyAssetTrendObservation[];
  /** 来源趋势的首个资产日期，独立于查询区间和资金记录。 */
  firstDay?: string;
  investmentHistory?: SourceInvestmentHistory | null;
  investmentRecords: SourceInvestmentRecord[];
}

export interface AssetSourceDetails {
  readSourceDetail(query: AssetSourceDetailQuery): Promise<AssetSourceDetailResult>;
  listSourceInvestmentHistories(): Promise<SourceInvestmentHistory[]>;
  listSourceInvestmentRecords(sourceId?: string): Promise<SourceInvestmentRecord[]>;
  saveSourceInvestmentRecord(
    sourceId: string,
    input: SourceInvestmentRecordInput,
    capturedAt: string,
  ): Promise<void>;
  deleteSourceInvestmentRecord(sourceId: string, id: string): Promise<void>;
}
