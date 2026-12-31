import type {
  AssetSnapshot,
  AssetSourceKind,
  AssetSourceSyncState,
  ManualAssetClass,
  ManualAssetRecord,
} from "@/server/ports";
import type { InvestmentBookId, manualSourceBookAssetHistory } from "@/domain/investment-books";

export interface AssetSourceView {
  portfolio?: import("@/domain/account-portfolio").AccountPortfolio;
  id: string;
  kind: AssetSourceKind;
  investmentBookId?: InvestmentBookId | null;
  label: string;
  displayName?: string;
  accountId: string;
  snapshot: AssetSnapshot;
  sync: AssetSourceSyncState;
  ignoredAssetKeys?: string[];
  includedAssetKeys?: string[];
  hasManualRecord?: boolean;
  manualAssetClass?: ManualAssetClass;
  manualRecords?: ManualAssetRecord[];
  trendHistory?: ReturnType<typeof manualSourceBookAssetHistory>;
  lifecycle?: "connected" | "disconnected";
}
