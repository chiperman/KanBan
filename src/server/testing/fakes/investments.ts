import type { BookMemberChange, BookMemberSource, BookSource, InvestmentBookId, InvestmentBookState, InvestmentBookStore, ManualAssetWrite } from "@/domain/investment-books";
import type { InMemoryDailyAssetSnapshots, InMemoryManualAssetRecords } from "./stores";
import { preferSourceHistory } from "@/domain/source-history-projection";
import { manualSourceTrendEntries, sourceTrendEntries } from "@/domain/daily-trend-observations";
import type { AssetExchangeRate, ManualAssetClass } from "@/domain/assets";
import { assertManualAssetRecordsWritable, manualTrendOpeningDay } from "@/domain/manual-asset-records";
import { InvestmentBookLedger } from "@/server/investment-books";
import type {
  AssetSourceDetailQuery,
  SourceHistoryQuery,
  AssetSourceDetails,
  AssetSourceSummary,
  AssetSources,
  DailyAssetSnapshots,
  DailyAssetSourceSnapshot,
  InvestmentCashflows,
  ManualAssetRecords,
} from "@/server/ports";

export class InMemoryAssetSourceDetails implements AssetSourceDetails {
  constructor(
    private readonly sources: AssetSources,
    private readonly manualRecords: ManualAssetRecords,
    private readonly snapshots: DailyAssetSnapshots,
  ) {}

  async readSourceHistory(query: SourceHistoryQuery) {
    const { sources, history } = await this.readSourceDetail(query);
    return sources.some(source => source.id === query.sourceId) ? { history, funding: [] } : null;
  }

  async readSourceDetail(query: AssetSourceDetailQuery) {
    const [sources, manualRecords, history, imported] = await Promise.all([
      this.sources.list(), this.manualRecords.list(),
      query.includeHistory === false ? [] : this.snapshots.listTrendObservations(),
      query.includeHistory === false ? [] : this.snapshots.listImportedSourceHistoryObservations(),
    ]);
    const records = manualRecords.filter(row => row.sourceId === query.sourceId);
    const openingDay = manualTrendOpeningDay(records, query.from);
    const byDay = new Map<string, DailyAssetSourceSnapshot>();
    const rates = new Map<string, AssetExchangeRate[]>();
    for (const observation of history) {
      const source = observation.sources.find(row => row.sourceId === query.sourceId);
      if (source) byDay.set(observation.day, source);
      if (observation.exchangeRates) rates.set(observation.day, observation.exchangeRates);
    }
    for (const row of imported) {
      if (row.sourceId !== query.sourceId) continue;
      const selected = preferSourceHistory(row, byDay.get(row.day));
      if (selected) byDay.set(row.day, selected);
    }
    const entries = records.length
      ? manualSourceTrendEntries(records, history.map(({ day, exchangeRates }) => ({
          day, total: byDay.get(day)?.total, rates: () => exchangeRates,
        })))
      : sourceTrendEntries(byDay, rates);
    return structuredClone({
      sources,
      manualRecords: records,
      history: entries
        .filter(row => (!query.from || row.day >= query.from || row.day === openingDay) && (!query.to || row.day <= query.to)),
      firstDay: sources.find(source => source.id === query.sourceId)?.kind === "manual"
        ? records.at(-1)?.day
        : [...byDay.keys()].sort()[0],
      investmentHistory: null,
      investmentRecords: [],
      funding: [],
    });
  }

  async listSourceInvestmentHistories() { return []; }
  async listSourceInvestmentRecords() { return []; }
  async saveSourceInvestmentRecord(): Promise<void> {
    throw new Error("资金记账已统一到三本账，请到投资账本中选择账本操作");
  }
  async deleteSourceInvestmentRecord(): Promise<void> {
    throw new Error("资金记账已统一到三本账，请到投资账本中选择账本操作");
  }
}

export class InMemoryInvestmentBooks implements InvestmentBookStore {
  private state: InvestmentBookState | undefined;
  private pending: Promise<unknown> = Promise.resolve();

  constructor(
    private readonly sources: AssetSources,
    private readonly cashflows: InvestmentCashflows,
    private readonly details: AssetSourceDetails,
    private readonly manualRecords: InMemoryManualAssetRecords,
    private readonly snapshots: InMemoryDailyAssetSnapshots,
  ) {}

  private run<T>(operation: (ledger: InvestmentBookLedger, sources: AssetSourceSummary[]) => T | Promise<T>): Promise<T> {
    const result = this.pending.then(async () => {
      const [sources, cashflows, histories, sourceRecords, imported] = await Promise.all([
        this.sources.list(), this.cashflows.list(),
        this.details.listSourceInvestmentHistories(), this.details.listSourceInvestmentRecords(),
        this.snapshots.listImportedSourceHistoryObservations(),
      ]);
      let state = structuredClone(this.state);
      const ledger = new InvestmentBookLedger({
        read: () => structuredClone(state),
        write: next => { state = structuredClone(next); },
      }, {
        listBookMemberSourcesSync: () => sources,
        listSourcesSync: () => sources,
        listInvestmentCashflowsSync: () => cashflows,
        listSourceInvestmentHistories: () => histories,
        listSourceInvestmentRecordsSync: () => sourceRecords,
        listManualAssetRecordsSync: () => this.manualRecords.listSync(),
        manualRecord: (id, day) => this.manualRecords.listSync().find(record => record.sourceId === id && record.day === day),
        listImportedSourceHistoryObservationsSync: () => imported,
        listDailyAssetTrendObservationsSync: day => {
          const observations = this.snapshots.listTrendObservationsSync();
          if (day === undefined) return observations;
          const days = new Set(typeof day === "string" ? [day] : day);
          return observations.filter(row => days.has(row.day));
        },
      });
      // 与 SQLite 事务一致：串行执行，失败时不提交本次状态。
      const value = await operation(ledger, sources);
      this.state = state;
      return value;
    });
    this.pending = result.catch(() => undefined);
    return result;
  }

  async readStoredInvestmentBooks() {
    await this.pending;
    return structuredClone(this.state);
  }
  readInvestmentBooks() { return this.run(ledger => ledger.read()); }
  changeWalletScope(source: BookSource, preferences: import("@/domain/evm-token-preferences").EvmPreferences, keys: string[], day: string) {
    return this.run(ledger => ledger.changeWalletScope(source, preferences, keys, day));
  }
  resolveScopeValues(source: BookSource) {
    return this.run(ledger => ledger.resolveScopeValues(source));
  }
  registerSource(source: BookSource, capturedAt: string, enrollment?: import("@/domain/source-investment-book").SourceEnrollment) {
    return this.run(ledger => ledger.registerSource(source, capturedAt, enrollment));
  }
  assignBook(source: BookSource, bookId: InvestmentBookId | null, day: string) {
    return this.run(ledger => ledger.assignBook(source, bookId, day));
  }
  classifyManualSource(source: BookMemberSource, assetClass: ManualAssetClass | null) {
    return this.run(ledger => ledger.classifyManualSource(source, assetClass));
  }
  saveBookRecord(bookId: InvestmentBookId, value: unknown, capturedAt: string, choices?: unknown) {
    return this.run(ledger => ledger.save(bookId, value, capturedAt, choices));
  }
  saveManualAsset(command: ManualAssetWrite) {
    return this.run(async (ledger, sources) => {
      const source = sources.find(item => item.id === command.sourceId);
      if (source) assertManualAssetRecordsWritable(source);
      const input = ledger.saveAsset(command);
      if (input) await this.manualRecords.record(command.sourceId, input, command.previous,
        source => ledger.resolveScopeValues(source));
    });
  }
  voidBookRecord(bookId: InvestmentBookId, id: string, previous: unknown, capturedAt: string) {
    return this.run(ledger => ledger.void(bookId, id, previous, capturedAt));
  }
  importBookHistory(bookId: InvestmentBookId, value: unknown, capturedAt: string, choices?: unknown) {
    return this.run(ledger => ledger.import(bookId, value, capturedAt, choices));
  }
  confirmBookMember(change: BookMemberChange, capturedAt: string) {
    return this.run(ledger => ledger.confirmMember(change, capturedAt));
  }
  resolveLegacyCashflow(bookId: InvestmentBookId, cashflowId: string, recordId: string | null, previous: unknown) {
    return this.run(ledger => ledger.resolveLegacy(bookId, cashflowId, recordId, previous));
  }
  removeSourceData(sourceId: string, sourceRecordIds?: readonly string[], source?: BookSource) {
    return this.run(ledger => ledger.removeSourceData(sourceId, sourceRecordIds, source));
  }
}
