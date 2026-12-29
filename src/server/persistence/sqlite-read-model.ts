import type { SourceInvestmentHistory } from "@/domain/source-investment-history";
import type { SourceInvestmentRecord } from "@/domain/source-investment-records";
import type { InvestmentCashflow } from "@/server/ports";
import type {
  AssetSourceDetailQuery,
  SourceHistoryQuery,
  AssetSourceSummary,
  DailyAssetSnapshot,
  DailyAssetTrendObservation,
  FormalDailySettlement,
  ImportedAssetSourceHistoryObservation,
  ManualAssetRecord,
} from "@/server/ports";
import type { DatabaseSync } from "node:sqlite";
import { SqliteFormalSettlementReadStore } from "./sqlite-formal-settlement-read-store";
import { SqliteInvestmentReadStore } from "./sqlite-investment-read-store";
import { marketCloseHistory } from "./sqlite-longbridge-daily-assets";
import { SqliteObservationReadStore } from "./sqlite-observation-read-store";
import { SqliteSourceReadStore } from "./sqlite-source-read-store";

/** SQLite 只读门面；按来源、观测、投资与正式日结领域委托查询模块。 */
export class SqliteDashboardReadModel {
  private readonly sources: SqliteSourceReadStore;
  private readonly observations: SqliteObservationReadStore;
  private readonly investments: SqliteInvestmentReadStore;
  private readonly formalSettlements: SqliteFormalSettlementReadStore;

  constructor(private readonly database: DatabaseSync) {
    this.sources = new SqliteSourceReadStore(database);
    this.observations = new SqliteObservationReadStore(database);
    this.investments = new SqliteInvestmentReadStore(database);
    this.formalSettlements = new SqliteFormalSettlementReadStore(database);
  }

  dailySourceRows(
    day: string,
    table: "daily_asset_source_snapshots" | "daily_asset_source_trend_observations" = "daily_asset_source_snapshots",
  ) {
    return this.observations.dailySourceRows(day, table);
  }

  listSourceConnections() {
    return this.sources.listSourceConnections();
  }

  listBookMemberSourcesSync() {
    return this.sources.listBookMemberSourcesSync();
  }

  listSourcesSync(detailSourceId?: string): AssetSourceSummary[] {
    return this.sources.listSourcesSync(detailSourceId);
  }

  sourceById(id: string) {
    return this.sources.sourceById(id);
  }

  listManualAssetRecordsSync(): ManualAssetRecord[] {
    return this.sources.listManualAssetRecordsSync();
  }

  latestManualRecord(sourceId: string) {
    return this.sources.listManualAssetRecordsSync({ sourceId, latestOnly: true })[0] ?? null;
  }

  manualRecord(sourceId: string, day: string) {
    return this.sources.listManualAssetRecordsSync({ sourceId, day })[0];
  }

  listInvestmentCashflowsSync(): InvestmentCashflow[] {
    return this.investments.listInvestmentCashflowsSync();
  }

  listDailyAssetSnapshotsSync(day?: string): DailyAssetSnapshot[] {
    return this.observations.listDailyAssetSnapshotsSync(day);
  }

  listDailyAssetTrendObservationsSync(day?: string | readonly string[]): DailyAssetTrendObservation[] {
    return this.observations.listDailyAssetTrendObservationsSync(day);
  }

  listImportedSourceHistoryObservationsSync(includeCloses = true): ImportedAssetSourceHistoryObservation[] {
    return this.observations.listImportedSourceHistoryObservationsSync(includeCloses);
  }

  readSourceHistory(query: SourceHistoryQuery) {
    const kind = this.sources.sourceKind(query.sourceId);
    if (kind === undefined) return null;
    const records = kind === "manual" ? this.sources.listManualAssetRecordsSync({ sourceId: query.sourceId }) : [];
    const closes = kind === "longbridge" ? marketCloseHistory(this.database, query) : [];
    return this.observations.sourceTrend(query, records, closes);
  }

  readSourceDetail(query: AssetSourceDetailQuery) {
    const sources = this.sources.listSourcesSync(query.sourceId);
    const manualRecords = this.sources.listManualAssetRecordsSync({ sourceId: query.sourceId });
    if (query.includeHistory === false) {
      return { sources, manualRecords, history: [], investmentRecords: [] };
    }
    const kind = sources.find(source => source.id === query.sourceId)?.kind;
    // 首日独立于展示区间，和区间走势共用本次读取的全部日结。
    const closes = kind === "longbridge" ? marketCloseHistory(this.database, { sourceId: query.sourceId }) : [];
    const investmentHistory = this.getSourceInvestmentHistory(query.sourceId);
    const investmentRecords = this.investments.listSourceInvestmentRecordsSync(query.sourceId);
    return {
      sources,
      manualRecords,
      history: this.observations.sourceTrend(query, manualRecords, closes),
      firstDay: kind === "manual"
        ? manualRecords.at(-1)?.day
        : this.observations.firstSourceObservationDay(query.sourceId, closes.find(row => row.complete)?.day),
      investmentHistory,
      investmentRecords,
    };
  }

  listSourceInvestmentRecordsSync(sourceId?: string): SourceInvestmentRecord[] {
    return this.investments.listSourceInvestmentRecordsSync(sourceId);
  }

  getSourceInvestmentHistory(sourceId: string) {
    return this.investments.getSourceInvestmentHistory(sourceId);
  }

  listSourceInvestmentHistories(): SourceInvestmentHistory[] {
    return this.investments.listSourceInvestmentHistories();
  }

  formalDailySettlementStatus(anchorKey: string) {
    return this.formalSettlements.statusByAnchorKey(anchorKey);
  }

  listFormalDailySettlementsSync(): FormalDailySettlement[] {
    return this.formalSettlements.list();
  }
}
