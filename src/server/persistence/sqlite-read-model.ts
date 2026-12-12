import { manualTrendOpeningDay } from "@/domain/manual-asset-records";
import { historicalRecordTotals } from "@/domain/valuation";
import type { SourceInvestmentHistory } from "@/domain/source-investment-history";
import type { SourceInvestmentRecord } from "@/domain/source-investment-records";
import type { InvestmentCashflow } from "@/server/ports";
import type { SqliteRow } from "@/server/persistence/contracts";
import type {
  AssetSourceDetailQuery,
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
import { SqliteObservationReadStore } from "./sqlite-observation-read-store";
import { SqliteSourceReadStore } from "./sqlite-source-read-store";

/** SQLite 只读门面；按来源、观测、投资与正式日结领域委托查询模块。 */
export class SqliteDashboardReadModel {
  private readonly sources: SqliteSourceReadStore;
  private readonly observations: SqliteObservationReadStore;
  private readonly investments: SqliteInvestmentReadStore;
  private readonly formalSettlements: SqliteFormalSettlementReadStore;

  constructor(database: DatabaseSync) {
    this.sources = new SqliteSourceReadStore(database);
    this.observations = new SqliteObservationReadStore(database);
    this.investments = new SqliteInvestmentReadStore(database);
    this.formalSettlements = new SqliteFormalSettlementReadStore(database);
  }

  dailySourceRows(
    day: string,
    table: "daily_asset_source_snapshots" | "daily_asset_source_trend_observations" = "daily_asset_source_snapshots",
  ): SqliteRow[] {
    return this.observations.dailySourceRows(day, table);
  }

  listBookMemberSourcesSync() {
    return this.sources.listBookMemberSourcesSync();
  }

  listSourcesSync(): AssetSourceSummary[] {
    return this.sources.listSourcesSync();
  }

  sourceById(id: string) {
    return this.sources.sourceById(id);
  }

  listManualAssetRecordsSync(): ManualAssetRecord[] {
    return this.sources.listManualAssetRecordsSync();
  }

  latestManualRecord(sourceId: string) {
    return this.sources.listManualAssetRecordsSync(sourceId, true)[0] ?? null;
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

  listImportedSourceHistoryObservationsSync(): ImportedAssetSourceHistoryObservation[] {
    return this.observations.listImportedSourceHistoryObservationsSync();
  }

  readSourceDetail(query: AssetSourceDetailQuery) {
    const sources = this.sources.listSourcesSync(query.sourceId);
    const manualRecords = this.sources.listManualAssetRecordsSync(query.sourceId);
    if (query.includeHistory === false) {
      return { sources, manualRecords, history: [], investmentRecords: [] };
    }
    const investmentHistory = this.investments.getSourceInvestmentHistory(query.sourceId);
    const investmentRecords = this.investments.listSourceInvestmentRecordsSync(query.sourceId);
    const history = this.observations.listDailyAssetTrendObservationsSync(undefined, query);
    const openingDay = manualTrendOpeningDay(manualRecords, query.from);
    if (openingDay) {
      history.push(...this.observations.listDailyAssetTrendObservationsSync(openingDay, { sourceId: query.sourceId }));
    }
    const imported = this.observations.listImportedSourceHistoryObservationsSync(query);
    const byDay = new Map(history.map(row => [row.day, row]));
    // 返回值只用于该来源页面；不向组合存储补造完整观测。
    for (const source of imported) {
      const rates = byDay.get(source.day)?.exchangeRates;
      const total = source.complete && (source.status ?? "complete") === "complete" && source.total.USD != null
        ? historicalRecordTotals({ currency: "USD", amount: source.total.USD }, rates, source.total)
        : source.total;
      byDay.set(source.day, {
        day: source.day,
        capturedAt: source.capturedAt,
        complete: false,
        status: "incomplete",
        total,
        sources: [{ ...source, total }],
      });
    }
    return {
      sources,
      manualRecords,
      history: [...byDay.values()].sort((a, b) => a.day.localeCompare(b.day)),
      firstDay: sources.find(source => source.id === query.sourceId)?.kind === "manual"
        ? manualRecords.at(-1)?.day
        : this.observations.firstSourceObservationDay(query.sourceId),
      investmentHistory,
      investmentRecords,
    };
  }

  listSourceInvestmentRecordsSync(sourceId?: string): SourceInvestmentRecord[] {
    return this.investments.listSourceInvestmentRecordsSync(sourceId);
  }

  listSourceInvestmentHistories(): SourceInvestmentHistory[] {
    return this.investments.listSourceInvestmentHistories();
  }

  listFormalDailySettlementsSync(): FormalDailySettlement[] {
    return this.formalSettlements.list();
  }
}
