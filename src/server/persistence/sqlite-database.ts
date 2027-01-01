import { sourceTrendFunding } from "@/domain/source-trend-funding";
import { categoryBook } from "@/domain/account-portfolio";
import { SqliteAssistantStore } from "./sqlite-assistant-store";
import { walletRefresh } from "@/server/valuation-scope";
import { isEvmWatchSourceKind } from "@/domain/asset-source-kinds";
import { applyEvmPreferences, updateEvmTokenPreferences } from "@/domain/evm-token-preferences";
import { verifyReconnect } from "../../../plugins/sdk/longbridge-binding";
import { requireLongbridgeCli, sameAccount, type LongbridgeAccountIdentity, type LongbridgeTransportStatus } from "@/server/asset-sources/longbridge-connection";
import { initialCollectionState, type BackgroundCollectionStore, type CollectionState } from "@/server/background-collection";
import { compareObservationTimes } from "@/domain/asset-history";
import { isRefreshableAssetSource, matchesSourceConnection } from "@/domain/asset-sources";
import type { SourceConnection, AssetSourceDetailQuery, SourceHistoryQuery, AssetSourceRefreshGuard, FormalSettlementMarkets } from "@/server/ports";
import { parseSourceInvestmentHistory, type SourceInvestmentHistory } from "@/domain/source-investment-history";
import type { BookMemberChange, InvestmentBookId, InvestmentBookStore, ManualAssetWrite } from "@/domain/investment-books";
import { InvalidSourceInvestmentRecordError, parseSourceInvestmentRecordInput, type SourceInvestmentRecord, type SourceInvestmentRecordInput } from "@/domain/source-investment-records";
import type { DatabaseSync } from "node:sqlite";
import { CryptoHistoryError, planCryptoHistory } from "@/server/crypto-history";
import { openSqliteDashboard, type SqliteDashboardComposition } from "./sqlite-database-composition";
import { shanghaiDay } from "@/domain/daily-asset-snapshots";
import { assertManualAssetRecordsWritable, manualAssetRecordChange } from "@/domain/manual-asset-records";
import { SqliteLongbridgeDailyAssets } from "./sqlite-longbridge-daily-assets";
import { sourceRefreshLeaseKey } from "./sqlite-refresh-state-store";
import type { MarketCloseResult } from "../../../plugins/sdk/longbridge-market-close";
import type { LongbridgeDailyAssetsConfig } from "@/server/asset-sources/longbridge-daily-assets";

import { type BusinessDataState } from "@/server/backup/business-data-backup";
import type { InvestmentCashflowStore } from "@/server/investment-cashflows";
import type { AssetFullRefreshStateDatabase, AssetSourceExternalCleanup, DashboardDatabase, FormalDailySettlementDatabase, FormalSettlementExecutionDatabase } from "@/server/persistence/contracts";
import { buildConnectedSource, type SourceAuthorizationResult, type SourceConnectionKind } from "@/server/persistence/source-record";
import type { AssetSourceSummary, BinanceAuthorizationResult, BitAuthorizationResult, BitgetAuthorizationResult, Card, CreateManualAssetSourceInput, DailyAssetSnapshot, DailyAssetTrendObservation, EvmWatchAuthorizationResult, FormalDailySettlement, FormalSettlementExecution, ImportedAssetSourceHistoryObservation, InvestmentCashflow, LongbridgeAuthorizationResult, ManualAssetClass, ManualAssetRecord, ManualAssetRecordInput, OkxAuthorizationResult } from "@/server/ports";

/** SQLite 业务适配器；装配与启动交由组合根，跨表事务仍在此编排。 */
export class SqliteDashboardDatabase
  implements DashboardDatabase, InvestmentCashflowStore, InvestmentBookStore, BackgroundCollectionStore,
    AssetFullRefreshStateDatabase, FormalDailySettlementDatabase, FormalSettlementExecutionDatabase
{
  readonly assistant: SqliteAssistantStore;
  private readonly database: DatabaseSync;
  private readonly stores: SqliteDashboardComposition;
  private readonly longbridgeDailyAssets: SqliteLongbridgeDailyAssets;

  constructor(
    databasePath: string,
  ) {
    this.stores = openSqliteDashboard(databasePath);
    this.database = this.stores.database;
    this.assistant = new SqliteAssistantStore(databasePath, this.database, this.stores.transactions);
    this.longbridgeDailyAssets = new SqliteLongbridgeDailyAssets(this.stores);
  }

  reviewCryptoHistory(today: string, contents?: unknown, revision?: string) {
    const { readModel, transactions, observations, investmentBooks } = this.stores;
    const plan = () => planCryptoHistory(today, {
      accounts: readModel.listSourcesSync(),
      history: readModel.listImportedSourceHistoryObservationsSync(false),
      observations: readModel.listDailyAssetTrendObservationsSync(),
      state: investmentBooks.preview(),
      manualRecords: readModel.listManualAssetRecordsSync(),
    }, contents);
    if (revision === undefined) return transactions.read(() => plan().review);
    return this.transaction(() => {
      const { review, changes } = plan();
      if (!contents || revision !== review.revision) {
        throw new CryptoHistoryError("文件、账户范围或账本记录有变化，请重新预览");
      }
      observations.writeImportedHistory(changes, "import");
      return review;
    });
  }

  async listLongbridgeDailyAssets(now: string) {
    return this.stores.transactions.read(() => this.longbridgeDailyAssets.list(now));
  }
  detachLongbridgeArchive(cleanupId: string, account: LongbridgeAccountIdentity, detach: () => undefined): void {
    this.transaction(() => this.stores.sourceConnections.detachLongbridgeArchive(cleanupId, account, detach));
  }
  async claimLongbridgeDailyAssets(token: string, now: string) { return this.transaction(() => this.longbridgeDailyAssets.claim(token, now)); }
  longbridgeMarketCloseEnabled(id: string) { return this.longbridgeDailyAssets.enabled(id); }
  async releaseLongbridgeDailyAssets(token: string) { this.transaction(() => this.longbridgeDailyAssets.release(token)); }
  configureLongbridgeMarketClose(sourceId: string, fromDay: string, enabled: boolean) {
    this.transaction(() => this.longbridgeDailyAssets.configure(sourceId, fromDay, enabled));
  }
  async saveLongbridgeDailyAssets(config: LongbridgeDailyAssetsConfig, rows: MarketCloseResult[], now: string, token: string) {
    this.transaction(() => this.longbridgeDailyAssets.save(config, rows, now, token));
  }

  longbridgeAccount(sourceId: string): LongbridgeAccountIdentity | null {
    return this.stores.sourceConnections.longbridgeAccount(sourceId);
  }

  pinLongbridgeAccount(sourceId: string, account: LongbridgeAccountIdentity): void {
    this.transaction(() => this.stores.sourceConnections.pinLongbridgeAccount(sourceId, account));
  }

  longbridgeConnectionState() {
    return this.stores.transactions.read(() => this.stores.sourceConnections.longbridgeConnectionState());
  }

  longbridgeTransport(sourceId: string): LongbridgeTransportStatus | null {
    return this.stores.sourceConnections.longbridgeTransport(sourceId);
  }

  recordLongbridgeTransport(reference: string, status: LongbridgeTransportStatus): void {
    this.transaction(() => this.stores.sourceConnections.recordLongbridgeTransport(reference, status));
  }

  readonly refreshGuard: AssetSourceRefreshGuard = {
    claim: (input) => Promise.resolve(this.transaction(() => {
      const connected = this.database.prepare(
        "SELECT 1 FROM asset_sources WHERE id = ? AND kind <> 'manual' AND lifecycle IS NOT 'disconnected'",
      ).get(input.sourceId);
      return !!connected && this.stores.refreshState.claimLease(
        sourceRefreshLeaseKey(input.sourceId), input.token, input.now, input.leaseMs,
      );
    })),
    readOwned: (input) => Promise.resolve(this.stores.transactions.read(() => {
      if (!this.stores.refreshState.ownsLease(sourceRefreshLeaseKey(input.sourceId), input.token, input.now)) return "lease-lost";
      return this.stores.readModel.sourceById(input.sourceId);
    })),
    commit: (input) => Promise.resolve(this.transaction(() => {
      if (!this.stores.refreshState.ownsLease(sourceRefreshLeaseKey(input.sourceId), input.token, input.now)) return false;
      const current = this.stores.readModel.sourceById(input.sourceId);
      if (!current || !matchesSourceConnection(current, input.source)) return false;
      const next = walletRefresh(current, input.source);
      const upToDate = compareObservationTimes(next.snapshot.syncedAt, current.snapshot.syncedAt) >= 0 &&
        compareObservationTimes(next.sync.lastAttemptAt, current.sync.lastAttemptAt) >= 0;
      if (!upToDate) return false;
      if (input.result === "failure") {
        this.stores.sourceData.updateFailedSync(current.id, next.sync);
        return true;
      }
      if (current.kind === "longbridge" && next.sync.status === "current") {
        this.stores.sourceConnections.verifyLongbridgeBinding(current);
      }
      this.stores.sourceData.writeSnapshotAndSync({ id: current.id, snapshot: next.snapshot, sync: next.sync });
      if (input.result === "all") this.stores.observations.recordSource(next.id, next.snapshot.syncedAt);
      // 仅刷新行情也能给待定关注提供首价，不据此创建完整观测。
      if (next.sync.status === "current" && (input.result === "all" || isEvmWatchSourceKind(next.kind))) {
        this.stores.investmentBooks.resolveScopeValues(next);
      }
      return true;
    })),
    release: (input) => Promise.resolve(this.transaction(() => this.stores.refreshState.releaseLease(
      sourceRefreshLeaseKey(input.sourceId), input.token,
    ))),
  };

  async hasSettledRefreshCycle(attemptedAt: string): Promise<boolean> {
    // 同一快照内核对周期和连接。最后一个来源断开时仍由同步服务清空周期。
    return this.stores.transactions.read(() => {
      const cycle = this.stores.refreshState.read();
      return cycle.attemptedAt === attemptedAt && cycle.inProgressAt === null &&
        this.stores.readModel.listSourceConnections().some(isRefreshableAssetSource);
    });
  }

  async readCollectionState(): Promise<CollectionState | null> {
    return this.collectionState();
  }
  private collectionState(): CollectionState | null {
    const value = this.stores.metadata.get("background_collection_state");
    if (!value) return null;
    const saved = JSON.parse(value) as CollectionState;
    const state = initialCollectionState(saved.checkedAt);
    // 只恢复当前调度器使用的字段，避免将已停用的任务带入下一轮。
    const entries = Object.entries(saved).filter(([key]) => Object.hasOwn(state, key));
    return { ...state, ...Object.fromEntries(entries) };
  }
  async saveCollectionState(state: CollectionState, token: string, now: string): Promise<boolean> {
    return this.transaction(() => {
      if (!this.stores.refreshState.ownsLease("background_collection_lease", token, now)) return false;
      this.stores.metadata.set("background_collection_state", JSON.stringify(state));
      return true;
    });
  }
  async claimCollection(token: string, now: string): Promise<boolean> {
    return this.transaction(() => this.stores.refreshState.claimLease("background_collection_lease", token, now, 5 * 60_000));
  }
  async releaseCollection(token: string): Promise<void> {
    this.transaction(() => this.stores.refreshState.releaseLease("background_collection_lease", token));
  }

  close(): void {
    this.database.close();
  }

  async readInvestmentBooks() {
    const { transactions, investmentBooks } = this.stores;
    const current = transactions.read(() => investmentBooks.readIfUnchanged());
    // 读事务结束后可能已有其他写入。迁移、成员变更或手工范围恢复都要在写锁内重新核对。
    return current ?? this.transaction(() => investmentBooks.read());
  }
  async readStoredInvestmentBooks() {
    return this.stores.investmentBooks.stored();
  }
  async saveBookRecord(bookId: InvestmentBookId, value: unknown, capturedAt: string, choices?: unknown): Promise<void> {
    this.transaction(() => this.stores.investmentBooks.save(bookId, value, capturedAt, choices));
  }
  async saveManualAsset(command: ManualAssetWrite): Promise<void> {
    this.transaction(() => {
      const source = this.stores.manualSources.requireWritableSource(command.sourceId);
      const input = this.stores.investmentBooks.saveAsset(command);
      if (input) this.recordManualChange(source, input, command.capturedAt);
    });
  }
  async voidBookRecord(bookId: InvestmentBookId, id: string, previous: unknown, capturedAt: string): Promise<void> {
    this.transaction(() => this.stores.investmentBooks.void(bookId, id, previous, capturedAt));
  }
  async importBookHistory(bookId: InvestmentBookId, value: unknown, capturedAt: string, choices?: unknown): Promise<void> {
    this.transaction(() => this.stores.investmentBooks.import(bookId, value, capturedAt, choices));
  }
  async confirmBookMember(change: BookMemberChange, capturedAt: string): Promise<void> {
    this.transaction(() => this.stores.investmentBooks.confirmMember(change, capturedAt));
  }
  async resolveLegacyCashflow(bookId: InvestmentBookId, cashflowId: string, recordId: string | null, previous: unknown): Promise<void> {
    this.transaction(() => this.stores.investmentBooks.resolveLegacy(bookId, cashflowId, recordId, previous));
  }
  private writeLegacyInvestment<T>(operation: () => T): T {
    return this.transaction(() => {
      if (this.database.prepare("SELECT 1 FROM investment_book_state WHERE id = 1").get()) {
        throw new Error("资金记账已统一到三本账，请到投资账本中选择账本操作");
      }
      return operation();
    });
  }

  async readAssetFullRefreshState(): Promise<{
    attemptedAt: string | null;
    inProgressAt: string | null;
  }> {
    return this.stores.refreshState.read();
  }

  async startAssetFullRefresh(attemptedAt: string): Promise<void> {
    this.transaction(() => this.stores.refreshState.start(attemptedAt));
  }

  async initializeAssetFullRefresh(attemptedAt: string): Promise<boolean> {
    return this.transaction(() => this.stores.refreshState.initialize(attemptedAt));
  }

  async claimAssetFullRefresh(input: {
    attemptedAt: string;
    intervalMs: number;
    staleAfterMs: number;
    force: boolean;
  }): Promise<"claimed" | "not-due" | "in-progress"> {
    return this.transaction(() => this.stores.refreshState.claim(input));
  }

  async finishAssetFullRefresh(attemptedAt?: string): Promise<void> {
    this.transaction(() => this.stores.refreshState.finish(attemptedAt));
  }

  async clearAssetFullRefresh(): Promise<void> {
    this.transaction(() => this.stores.refreshState.clear());
  }

  private transaction<T>(operation: () => T): T {
    return this.stores.transactions.run(operation);
  }

  async readSourceHistory(query: SourceHistoryQuery) {
    return this.stores.transactions.read(() => {
      const { readModel, investmentBooks } = this.stores;
      const history = readModel.readSourceHistory(query);
      if (history === null) return null;
      const funding = sourceTrendFunding(query.sourceId, investmentBooks.stored(),
        readModel.getSourceInvestmentHistory(query.sourceId), readModel.listSourceInvestmentRecordsSync(query.sourceId));
      return { history, funding };
    });
  }

  async readSourceDetail(query: AssetSourceDetailQuery) {
    return this.stores.transactions.read(() => {
      const detail = this.stores.readModel.readSourceDetail(query);
      return {
        ...detail,
        funding: query.includeHistory === false || !detail.sources.some(source => source.id === query.sourceId) ? [] :
          sourceTrendFunding(query.sourceId, this.stores.investmentBooks.stored(), detail.investmentHistory, detail.investmentRecords),
      };
    });
  }

  async listSourceInvestmentRecords(sourceId?: string): Promise<SourceInvestmentRecord[]> {
    return this.stores.readModel.listSourceInvestmentRecordsSync(sourceId);
  }

  async saveSourceInvestmentRecord(sourceId: string, input: SourceInvestmentRecordInput, capturedAt: string): Promise<void> {
    this.writeLegacyInvestment(() => {
      const record = parseSourceInvestmentRecordInput(input, capturedAt);
      this.stores.sourceInvestments.saveRecord(sourceId, record, capturedAt);
    });
  }

  async deleteSourceInvestmentRecord(sourceId: string, id: string): Promise<void> {
    this.writeLegacyInvestment(() => {
      if (!id.trim()) throw new InvalidSourceInvestmentRecordError("记录 ID 无效");
      this.stores.sourceInvestments.deleteRecord(sourceId, id);
    });
  }

  async listSourceInvestmentHistories(): Promise<SourceInvestmentHistory[]> {
    return this.stores.readModel.listSourceInvestmentHistories();
  }

  async importSourceInvestmentHistory(input: unknown): Promise<{ imported: boolean; records: number }> {
    return this.writeLegacyInvestment(() =>
      this.stores.sourceInvestments.importHistory(parseSourceInvestmentHistory(input)),
    );
  }

  async listAssetCards(): Promise<Card[]> {
    return this.stores.cards.list();
  }

  async replaceAssetCards(cards: Card[]): Promise<void> {
    this.transaction(() => this.stores.cards.replace(cards));
  }

  async listSourceConnections() {
    return this.stores.readModel.listSourceConnections();
  }

  async readAssetSource(sourceId: string) {
    return this.stores.transactions.read(() => this.stores.readModel.sourceById(sourceId));
  }

  async listSources(): Promise<AssetSourceSummary[]> {
    return this.stores.transactions.read(() => this.stores.readModel.listSourcesSync());
  }

  async replaceSources(sources: AssetSourceSummary[]): Promise<void> {
    this.transaction(() => this.stores.sourceReplacement.replace(sources));
  }

  async updateSource(source: AssetSourceSummary): Promise<void> {
    this.transaction(() => this.stores.sourceData.update(source));
  }

  // 版本只在本连接内比较。data_version 感知其他连接提交，total_changes 覆盖本连接写入。
  dataVersion(): string {
    return this.stores.transactions.dataVersion();
  }

  async listDailyAssetSnapshots(): Promise<DailyAssetSnapshot[]> {
    return this.stores.transactions.read(() => this.stores.readModel.listDailyAssetSnapshotsSync());
  }

  async listDailyAssetTrendObservations(): Promise<DailyAssetTrendObservation[]> {
    return this.stores.transactions.read(() => this.stores.readModel.listDailyAssetTrendObservationsSync());
  }

  async readDailyAssetBaseline(day: string): Promise<DailyAssetSnapshot | undefined> {
    return this.stores.transactions.read(() => this.stores.readModel.listDailyAssetSnapshotsSync(day)[0]);
  }

  async readDailyAssetTrendObservation(day: string): Promise<DailyAssetTrendObservation | undefined> {
    return this.stores.transactions.read(() => this.stores.readModel.listDailyAssetTrendObservationsSync(day)[0]);
  }

  async listImportedSourceHistoryObservations(): Promise<
    ImportedAssetSourceHistoryObservation[]
  > {
    return this.stores.transactions.read(() => this.stores.readModel.listImportedSourceHistoryObservationsSync());
  }

  async listManualAssetRecords(): Promise<ManualAssetRecord[]> {
    return this.stores.readModel.listManualAssetRecordsSync();
  }

  async listInvestmentCashflows(): Promise<InvestmentCashflow[]> {
    return this.stores.readModel.listInvestmentCashflowsSync();
  }

  async createInvestmentCashflow(
    cashflow: InvestmentCashflow,
  ): Promise<void> {
    this.writeLegacyInvestment(() => this.stores.investmentCashflows.insert(cashflow));
  }

  async updateInvestmentCashflow(
    cashflow: InvestmentCashflow,
  ): Promise<void> {
    this.writeLegacyInvestment(() => this.stores.investmentCashflows.update(cashflow));
  }

  async deleteInvestmentCashflow(id: string): Promise<void> {
    this.writeLegacyInvestment(() => this.stores.investmentCashflows.delete(id));
  }

  async latestFormalSettlementExecution(): Promise<FormalSettlementExecution | null> {
    return this.stores.formalSettlementExecutions.latest();
  }

  readonly formalSettlementMarkets: FormalSettlementMarkets = {
    list: async () => this.stores.formalSettlementMarkets.list(),
    record: async (observations) => {
      if (observations.length === 0) return;
      this.transaction(() => this.stores.formalSettlementMarkets.record(observations));
    },
  };

  async recordFormalSettlementExecution(execution: FormalSettlementExecution): Promise<void> {
    this.transaction(() => this.stores.formalSettlementExecutions.record(execution));
  }

  async formalDailySettlementStatus(anchorKey: string) {
    return this.stores.readModel.formalDailySettlementStatus(anchorKey);
  }

  async listFormalDailySettlements(): Promise<FormalDailySettlement[]> {
    return this.stores.transactions.read(() => this.stores.readModel.listFormalDailySettlementsSync());
  }



  async recordFormalDailySettlementIfAbsent(
    settlement: FormalDailySettlement,
  ): Promise<boolean> {
    return this.transaction(() => this.stores.formalSettlements.insert(settlement));
  }

  async validateBusinessData(state: BusinessDataState): Promise<void> {
    const { database, businessData, transactions } = openSqliteDashboard(null);
    try {
      database.exec("BEGIN IMMEDIATE");
      businessData.replace(state);
      transactions.assertIntegrity();
      database.exec("ROLLBACK");
    } catch (error) {
      try {
        if (database.isTransaction) database.exec("ROLLBACK");
      } catch {
        // 优先抛出备份验证错误。
      }
      throw error;
    } finally {
      database.close();
    }
  }

  async readBusinessData(): Promise<BusinessDataState> {
    return this.stores.transactions.read(() => this.readBusinessDataSync());
  }

  private readBusinessDataSync(): BusinessDataState {
    return {
      assetCards: this.stores.cards.list(),
      assetSources: this.stores.readModel.listSourcesSync(),
      dailyAssetSnapshots: this.stores.readModel.listDailyAssetSnapshotsSync(),
      dailyAssetTrendObservations: this.stores.readModel.listDailyAssetTrendObservationsSync(),
      importedAssetSourceHistoryObservations: this.stores.readModel.listImportedSourceHistoryObservationsSync(false),
      investmentCashflows: this.stores.readModel.listInvestmentCashflowsSync(),
      manualAssetRecords: this.stores.readModel.listManualAssetRecordsSync(),
      formalDailySettlements: this.stores.readModel.listFormalDailySettlementsSync(),
      sourceInvestmentHistories: this.stores.readModel.listSourceInvestmentHistories(),
      sourceInvestmentRecords: this.stores.readModel.listSourceInvestmentRecordsSync(),
      investmentBooks: this.stores.investmentBooks.stored(),
    };
  }

  async replaceBusinessData(state: BusinessDataState): Promise<void>;
  async replaceBusinessData<T>(state: BusinessDataState, review: (current: BusinessDataState) => T): Promise<T>;
  async replaceBusinessData<T>(state: BusinessDataState, review?: (current: BusinessDataState) => T): Promise<T | void> {
    return this.transaction(() => {
      const result = review?.(this.readBusinessDataSync());
      this.replaceBusinessDataSync(state);
      return result;
    });
  }

  assertEmptyForMigration(): void {
    // 只查询是否存在记录，避免为了拒绝迁移而读取整个目标库。
    const occupied = this.database.prepare(`
      SELECT 1 WHERE EXISTS (SELECT 1 FROM asset_sources)
        OR EXISTS (SELECT 1 FROM asset_cards)
        OR EXISTS (SELECT 1 FROM daily_asset_snapshots)
        OR EXISTS (SELECT 1 FROM daily_asset_trend_observations)
        OR EXISTS (SELECT 1 FROM imported_asset_source_history_observations)
        OR EXISTS (SELECT 1 FROM manual_asset_records)
        OR EXISTS (SELECT 1 FROM investment_cashflows)
        OR EXISTS (SELECT 1 FROM investment_book_state)
        OR EXISTS (SELECT 1 FROM asset_source_investment_histories)
        OR EXISTS (SELECT 1 FROM source_investment_records)
        OR EXISTS (SELECT 1 FROM formal_daily_settlements)
        OR EXISTS (SELECT 1 FROM formal_settlement_execution)
        OR EXISTS (SELECT 1 FROM schema_metadata WHERE key <> 'schema_version')
    `).get();
    if (occupied) throw new Error("目标 SQLite 已包含业务数据，拒绝覆盖；请指定新的数据库文件");
  }

  migrateIntoEmptyDatabase(state: BusinessDataState): void {
    this.transaction(() => {
      // 试恢复期间其他连接仍可提交，必须在取得写锁后重新检查。
      this.assertEmptyForMigration();
      this.replaceBusinessDataSync(state);
    });
  }

  private replaceBusinessDataSync(state: BusinessDataState): void {
    this.stores.sourceConnections.queueReplacedCredentials(state.assetSources);
    this.stores.businessData.replace(state);
    this.resetCollectionAfterReplacement();
    this.stores.transactions.assertIntegrity();
  }

  private resetCollectionAfterReplacement(): void {
    const { refreshState, metadata } = this.stores;
    refreshState.clear();
    for (const { key } of metadata.listByPrefix(sourceRefreshLeaseKey(""))) refreshState.revokeLease(key);
    refreshState.revokeLease("background_collection_lease");
    this.longbridgeDailyAssets.resetAfterRestore();
    const previous = this.collectionState();
    if (previous) metadata.set("background_collection_state", JSON.stringify(initialCollectionState(previous.checkedAt, previous)));
  }

  async createDailyAssetSnapshotIfAbsent(
    snapshot: DailyAssetSnapshot,
  ): Promise<boolean> {
    return this.transaction(() => {
      const inserted = this.stores.observations.insertBaseline(snapshot);
      if (inserted) this.stores.observations.upsertTrend(snapshot);
      return inserted;
    });
  }

  async recordDailyAssetObservation(
    snapshot: DailyAssetTrendObservation,
    createBaseline: boolean,
  ): Promise<void> {
    this.transaction(() => this.stores.observations.record(snapshot, createBaseline));
  }

  async setAssetCardHidden(sourceId: string, hidden: boolean): Promise<void> {
    this.transaction(() => this.stores.cards.setHidden(sourceId, hidden));
  }

  async setAccountPortfolio(sourceId: string, value: import("@/domain/account-portfolio").AccountPortfolio): Promise<void> {
    this.transaction(() => {
      const source = this.stores.readModel.sourceById(sourceId);
      if (!source) throw new Error("资产来源不存在");
      this.stores.investmentBooks.assignBook(source, categoryBook(value.category), shanghaiDay(new Date()));
      this.stores.sourceData.setPortfolio(sourceId, value);
    });
  }

  async setAssetSourceDisplayName(
    sourceId: string,
    displayName: string | null,
  ): Promise<void> {
    this.transaction(() => this.stores.sourceData.setDisplayName(sourceId, displayName));
  }

  async setAssetSourceManualClass(
    sourceId: string,
    assetClass: ManualAssetClass | null,
  ): Promise<void> {
    this.transaction(() => {
      const source = this.stores.readModel.sourceById(sourceId);
      const classification = this.stores.investmentBooks.classifyManualSource(source, assetClass);
      this.stores.sourceData.setManualClass(sourceId, assetClass, classification.investmentBookId);
    });
  }

  async changeEvmTokenPreference(
    sourceId: string,
    assetKeys: string[],
    status: "included" | "ignored",
  ): Promise<void> {
    this.transaction(() => {
      const source = this.stores.readModel.sourceById(sourceId);
      if (!source) throw new Error("资产来源不存在");
      const preferences = updateEvmTokenPreferences(source, assetKeys, status);
      this.revokeSourceRequests(sourceId);
      this.stores.sourceData.setEvmTokenPreferences(sourceId, preferences.ignoredAssetKeys, preferences.includedAssetKeys);
      const updated = applyEvmPreferences(source, preferences);
      this.stores.sourceData.writeSnapshotAndSync(updated);
      const today = shanghaiDay(new Date());
      this.stores.investmentBooks.changeWalletScope(source, preferences, assetKeys, today);
      if (source.lifecycle !== "disconnected" && shanghaiDay(source.snapshot.syncedAt) === today) {
        this.stores.observations.revalueWallet(updated, today);
      }
    });
  }

  async createManualAssetSource(
    input: CreateManualAssetSourceInput,
    capturedAt: string,
  ): Promise<void> {
    this.transaction(() => this.stores.manualSources.createManual(input, capturedAt, source =>
      this.stores.investmentBooks.registerSource(source, capturedAt, input.enrollment)));
  }

  async recordManualAssetSource(
    sourceId: string,
    input: ManualAssetRecordInput,
    capturedAt: string,
    previous?: unknown,
  ): Promise<void> {
    this.transaction(() => {
      const source = this.stores.manualSources.requireWritableSource(sourceId);
      const current = this.stores.readModel.manualRecord(sourceId, input.day);
      const change = manualAssetRecordChange(current, previous, input, shanghaiDay(capturedAt));
      if (change) {
        this.stores.investmentBooks.prepareManualChange(sourceId);
        this.recordManualChange(source, change, capturedAt);
      }
    });
  }

  private recordManualChange(source: AssetSourceSummary, change: ManualAssetRecordInput, capturedAt: string) {
    this.stores.manualSources.recordManual(source, change, capturedAt);
    this.refreshManualScope(source.id);
  }

  private refreshManualScope(sourceId: string) {
    const source = this.stores.readModel.sourceById(sourceId);
    if (source) this.stores.investmentBooks.resolveScopeValues(source);
  }

  async deleteManualAssetSourceRecord(
    sourceId: string,
    day: string,
    previous: unknown,
    capturedAt: string,
  ): Promise<void> {
    this.transaction(() => {
      const source = this.stores.manualSources.requireWritableSource(sourceId);
      this.stores.investmentBooks.prepareManualChange(sourceId);
      this.stores.manualSources.deleteManualRecord(source, day, previous, capturedAt);
      this.refreshManualScope(sourceId);
    });
  }

  private revokeSourceRequests(sourceId: string): void {
    this.stores.refreshState.revokeLease(sourceRefreshLeaseKey(sourceId));
    this.longbridgeDailyAssets.revoke(sourceId);
  }

  async disconnectAssetSource(sourceId: string): Promise<string | null> {
    return this.transaction(() => {
      const { manual, reference } = this.stores.sourceConnections.disconnect(sourceId);
      if (!manual) {
        this.revokeSourceRequests(sourceId);
        this.clearRefreshCycleWhenNoAutomaticSources();
      }
      return reference;
    });
  }

  async restoreAssetSource(sourceId: string, credentialReference: string | null): Promise<void> {
    this.transaction(() => this.stores.sourceConnections.restore(sourceId, credentialReference));
  }

  async deleteAssetSourceData(sourceId: string): Promise<string | null> {
    return this.transaction(() => this.deleteSourceData(sourceId).reference);
  }

  async rollbackAssetSourceConnection(credentialReference: string): Promise<AssetSourceExternalCleanup | null> {
    return this.transaction(() => {
      const source = this.database.prepare("SELECT id FROM asset_sources WHERE credential_reference = ?")
        .get(credentialReference) as { id: string } | undefined;
      return source ? this.deleteSourceData(source.id).cleanup : null;
    });
  }

  private deleteSourceData(sourceId: string) {
    const sourceRecordIds = this.stores.readModel.listSourceInvestmentRecordsSync(sourceId).map(record => record.id);
    this.longbridgeDailyAssets.revoke(sourceId);
    const source = this.stores.readModel.sourceById(sourceId);
    if (source) assertManualAssetRecordsWritable(source);
    this.stores.investmentBooks.removeSourceData(sourceId, sourceRecordIds, source);
    const result = this.stores.sourceConnections.delete(sourceId);
    this.stores.metadata.delete(sourceRefreshLeaseKey(sourceId));
    this.clearRefreshCycleWhenNoAutomaticSources();
    return result;
  }

  private clearRefreshCycleWhenNoAutomaticSources(): void {
    if (!this.stores.readModel.listSourceConnections().some(isRefreshableAssetSource)) this.stores.refreshState.clear();
  }

  async listPendingAssetSourceCleanups(): Promise<AssetSourceExternalCleanup[]> {
    return this.stores.transactions.read(() =>
      this.stores.sourceConnections.listPendingExternalCleanups(),
    );
  }

  async completeAssetSourceCleanup(id: string): Promise<void> {
    this.transaction(() => this.stores.sourceConnections.completeExternalCleanup(id));
  }

  async recordPendingAssetSourceCleanup(cleanup: AssetSourceExternalCleanup): Promise<void> {
    this.transaction(() => this.stores.sourceConnections.recordExternalCleanup(cleanup));
  }

  async removeSourceData(sourceId: string): Promise<void> {
    this.transaction(() => this.stores.investmentBooks.removeSourceData(sourceId));
  }

  async connectLongbridge(
    result: LongbridgeAuthorizationResult,
    credentialReference: string,
    capturedAt: string,
  ): Promise<void> {
    this.connectAssetSource("longbridge", result, credentialReference, capturedAt);
  }

  async connectPlugin(kind: import("@/server/asset-source-plugins/protocol").AssetSourcePluginId, result: import("@/server/asset-source-plugins/protocol").AssetSourcePluginAuthorization, reference: string, capturedAt: string, checked?: SourceConnection[]): Promise<void> {
    this.connectAssetSource(kind, result, reference, capturedAt, checked);
  }

  async connectBinance(
    result: BinanceAuthorizationResult,
    credentialReference: string,
    capturedAt: string,
  ): Promise<void> {
    this.connectAssetSource("binance", result, credentialReference, capturedAt);
  }

  async reconnectAssetSource(
    sourceId: string,
    sourceKind: SourceConnectionKind,
    result: SourceAuthorizationResult,
    credentialReference: string,
    checked?: SourceConnection[],
  ): Promise<void> {
    return this.transaction(() => {
      if (sourceKind === "longbridge") {
        const connection = requireLongbridgeCli(credentialReference, result.account.id);
        const state = this.stores.sourceConnections.longbridgeConnectionState();
        const source = state.sources.find(item => item.id === sourceId);
        if (!source || source.accountId !== connection.accountId) throw new Error("长桥来源账户编号已改变");
        verifyReconnect(source, state.accounts[sourceId] ?? null, connection.account);
        this.stores.metadata.set(`longbridge_account:${sourceId}`, JSON.stringify(connection.account));
        const key = `longbridge_daily_assets:${sourceId}`;
        const daily = this.stores.metadata.get(key);
        if (daily) {
          const config = JSON.parse(daily) as LongbridgeDailyAssetsConfig;
          sameAccount(config.account, connection.account);
          this.stores.metadata.set(key, JSON.stringify({ ...config, credentialReference }));
        }
      }
      this.stores.sourceConnections.reconnect(sourceId, sourceKind, result, credentialReference, checked);
      const source = this.stores.readModel.sourceById(sourceId);
      if (source) this.stores.investmentBooks.resolveScopeValues(source);
      this.revokeSourceRequests(sourceId);
    });
  }

  async connectOkx(
    result: OkxAuthorizationResult,
    credentialReference: string,
    capturedAt: string,
  ): Promise<void> {
    this.connectAssetSource("okx", result, credentialReference, capturedAt);
  }

  async connectBitget(
    result: BitgetAuthorizationResult,
    credentialReference: string,
    capturedAt: string,
  ): Promise<void> {
    this.connectAssetSource("bitget", result, credentialReference, capturedAt);
  }

  async connectBit(
    result: BitAuthorizationResult,
    credentialReference: string,
    capturedAt: string,
  ): Promise<void> {
    this.connectAssetSource("bit", result, credentialReference, capturedAt);
  }

  async connectEvm(
    result: EvmWatchAuthorizationResult,
    credentialReference: string,
    capturedAt: string,
    checked?: SourceConnection[],
  ): Promise<void> {
    this.connectAssetSource("evm", result, credentialReference, capturedAt, checked);
  }

  private connectAssetSource(
    sourceKind: SourceConnectionKind,
    result: SourceAuthorizationResult,
    credentialReference: string,
    capturedAt: string,
    checked?: SourceConnection[],
  ): void {
    this.transaction(() => {
      const connected = buildConnectedSource(sourceKind, result, credentialReference);
      connected.source = walletRefresh(undefined, connected.source);
      this.stores.investmentBooks.registerSource(connected.source, capturedAt, result.enrollment);
      this.stores.sourceConnections.connect(connected, capturedAt, checked);
    });
  }
}
