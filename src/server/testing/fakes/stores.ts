import type {
  AssetCardStore,
  AssetFullRefreshState,
  AssetSourceSummary,
  AssetSourceDirectory,
  Card,
  Clock,
  CreateManualAssetSourceInput,
  DailyAssetSnapshot,
  DailyAssetSnapshots,
  DailyAssetTrendObservation,
  FormalDailySettlement,
  FormalDailySettlementRunner,
  FormalDailySettlements,
  ImportedAssetSourceHistoryObservation,
  InvestmentCashflow,
  ManualAssetRecord,
  ManualAssetRecordInput,
  ManualAssetRecords,
} from "@/server/ports";
import { isManualAssetSourcePaused } from "@/domain/asset-sources";
import type { InvestmentCashflowStore } from "@/server/investment-cashflows";
import {
  buildDailyAssetSnapshot,
  dailyTotals,
  manualDailySource,
  mergeDailyTrendObservation,
  shanghaiDay,
  sourceSnapshot,
} from "@/domain/daily-asset-snapshots";
import { assertManualAssetRecordsWritable, assertManualRecordCurrent, hasManualAssetRecord, InvalidManualAssetRecordError, manualAssetRecordChange } from "@/domain/manual-asset-records";
import { walletRefresh } from "@/server/valuation-scope";
import { withEffectiveEvmSnapshot } from "@/domain/evm-token-preferences";
import { manualAssetUpdate, type ManualTrendChange } from "@/server/persistence/observations";

export class InMemoryAssetCardStore implements AssetCardStore {
  private cards: Card[] = [];

  async list(): Promise<Card[]> {
    return this.cards;
  }

  async replaceAll(cards: Card[]): Promise<void> {
    this.cards = cards;
  }
}

export class InMemoryInvestmentCashflowStore
  implements InvestmentCashflowStore
{
  private cashflows: InvestmentCashflow[] = [];

  async listInvestmentCashflows(): Promise<InvestmentCashflow[]> {
    return structuredClone(this.cashflows);
  }

  async createInvestmentCashflow(cashflow: InvestmentCashflow): Promise<void> {
    this.cashflows.push(structuredClone(cashflow));
  }

  async updateInvestmentCashflow(cashflow: InvestmentCashflow): Promise<void> {
    const index = this.cashflows.findIndex(({ id }) => id === cashflow.id);
    if (index === -1) throw new Error("资金记录不存在");
    this.cashflows[index] = structuredClone(cashflow);
  }

  async deleteInvestmentCashflow(id: string): Promise<void> {
    const count = this.cashflows.length;
    this.cashflows = this.cashflows.filter((cashflow) => cashflow.id !== id);
    if (this.cashflows.length === count) throw new Error("资金记录不存在");
  }
}

export class FakeAssetSources implements AssetSourceDirectory {
  private sources: AssetSourceSummary[] = [];

  constructor(private readonly onRefresh: (source: AssetSourceSummary) => Promise<void>) {}

  async get(sourceId: string) {
    return this.sources.find(source => source.id === sourceId);
  }

  async listConnections() {
    return this.sources.map(({ id, kind, accountId, credentialReference, lifecycle }) =>
      ({ id, kind, accountId, credentialReference, lifecycle }));
  }

  async list(): Promise<AssetSourceSummary[]> {
    return this.sources;
  }

  async replaceAll(sources: AssetSourceSummary[]): Promise<void> {
    this.sources = sources.map(withEffectiveEvmSnapshot);
  }

  async update(source: AssetSourceSummary): Promise<void> {
    const index = this.sources.findIndex((item) => item.id === source.id);
    if (index === -1) return;
    const previous = this.sources[index];
    const updated = walletRefresh(previous, source);
    this.sources = this.sources.with(index, updated);
    if (updated.sync.status === "current" && source.snapshot !== previous.snapshot) {
      await this.onRefresh(updated);
    }
  }
}

export class InMemoryDailyAssetSnapshots implements DailyAssetSnapshots {
  private snapshots: DailyAssetSnapshot[] = [];
  private trendObservations: DailyAssetTrendObservation[] = [];
  private importedSourceHistoryObservations:
    ImportedAssetSourceHistoryObservation[] = [];

  async list(): Promise<DailyAssetSnapshot[]> {
    return this.snapshots;
  }

  listTrendObservationsSync() { return this.trendObservations; }

  async listTrendObservations(): Promise<DailyAssetTrendObservation[]> {
    return this.listTrendObservationsSync();
  }

  revalueWallet(source: AssetSourceSummary, day: string) {
    const trend = this.trendObservations.find(row => row.day === day);
    if (!trend?.sources.some(row => row.sourceId === source.id)) return;
    const sources = trend.sources.map(row => row.sourceId === source.id
      ? sourceSnapshot(source, day, trend.exchangeRates ?? []) : row);
    this.trendObservations = this.trendObservations.map(row => row === trend
      ? { ...row, sources, ...dailyTotals(sources) } : row);
  }

  async readBaseline(day: string): Promise<DailyAssetSnapshot | undefined> {
    return this.snapshots.find(row => row.day === day);
  }

  async readTrendObservation(day: string): Promise<DailyAssetTrendObservation | undefined> {
    return this.trendObservations.find(row => row.day === day);
  }

  async listImportedSourceHistoryObservations(): Promise<
    ImportedAssetSourceHistoryObservation[]
  > {
    return structuredClone(this.importedSourceHistoryObservations);
  }

  seedImportedSourceHistory(
    observations: ImportedAssetSourceHistoryObservation[],
  ): void {
    this.importedSourceHistoryObservations = structuredClone(observations);
  }

  async createIfAbsent(snapshot: DailyAssetSnapshot): Promise<boolean> {
    const existing = this.snapshots.find(({ day }) => day === snapshot.day);
    if (existing) return false;
    this.snapshots = [...this.snapshots, snapshot].sort((left, right) =>
      left.day.localeCompare(right.day),
    );
    this.trendObservations = [
      ...this.trendObservations.filter(({ day }) => day !== snapshot.day),
      structuredClone(snapshot),
    ].sort((left, right) => left.day.localeCompare(right.day));
    return true;
  }

  async record(snapshot: DailyAssetTrendObservation, createBaseline: boolean, recordedManualSourceId?: string): Promise<void> {
    const previous = this.trendObservations.find(row => row.day === snapshot.day);
    const merged = mergeDailyTrendObservation(previous, snapshot, recordedManualSourceId);
    const baselineIndex = this.snapshots.findIndex(row => row.day === snapshot.day);
    if (createBaseline && merged.complete && merged.status === "complete") {
      if (baselineIndex === -1) await this.createIfAbsent(merged);
      else if (this.snapshots[baselineIndex].status !== "complete") this.snapshots[baselineIndex] = structuredClone(merged);
    }
    this.trendObservations = [...this.trendObservations.filter(row => row.day !== snapshot.day), structuredClone(merged)]
      .sort((a, b) => a.day.localeCompare(b.day));
  }

  updateManualTrend(source: AssetSourceSummary, { day, record }: ManualTrendChange, all: AssetSourceSummary[]) {
    const previous = this.trendObservations.find(row => row.day === day);
    const paused = previous?.pausedManualSourceIds?.includes(source.id);
    if (record && day !== record.day && !previous) return;
    if (paused && record?.day !== day) record = null;
    if (!record && !previous) return;
    const sources = (previous?.sources ?? []).filter(item => item.sourceId !== source.id);
    if (record) sources.push(manualDailySource(source, record, previous?.exchangeRates));
    else if (sources.length === previous?.sources.length) return;
    this.trendObservations = this.trendObservations.filter(row => row.day !== day);
    if (!sources.length) return;
    const scope = previous ? previous.sourceScope : all.filter(item => !isManualAssetSourcePaused(item) &&
      hasManualAssetRecord(item)).map(item => item.id);
    const sourceScope = scope && record ? [...new Set([...scope, source.id])]
      : paused ? scope?.filter(id => id !== source.id) : scope;
    const pausedManualSourceIds = previous ? previous.pausedManualSourceIds
      : all.filter(isManualAssetSourcePaused).map(item => item.id);
    const snapshot = {
      day, capturedAt: sources[0].capturedAt, exchangeRates: [],
      ...previous, sourceScope, sources, ...dailyTotals(sources),
      pausedManualSourceIds: pausedManualSourceIds?.length ? pausedManualSourceIds : undefined,
    };
    this.trendObservations.push(structuredClone(snapshot));
    this.trendObservations.sort((a, b) => a.day.localeCompare(b.day));
  }

  removeSource(sourceId: string): void {
    const remove = (snapshot: DailyAssetTrendObservation): DailyAssetTrendObservation | null => {
      const sources = snapshot.sources.filter((source) => source.sourceId !== sourceId);
      if (sources.length === 0) return null;
      const sourceScope = snapshot.sourceScope?.filter(id => id !== sourceId);
      const pausedManualSourceIds = snapshot.pausedManualSourceIds?.filter(id => id !== sourceId);
      return { ...snapshot, sourceScope, sources, ...dailyTotals(sources),
        pausedManualSourceIds: pausedManualSourceIds?.length ? pausedManualSourceIds : undefined };
    };
    this.snapshots = this.snapshots.flatMap((snapshot) => {
      const updated = remove(snapshot);
      return updated ? [updated] : [];
    });
    this.trendObservations = this.trendObservations.flatMap((snapshot) => {
      const updated = remove(snapshot);
      return updated ? [updated] : [];
    });
  }
}

export class InMemoryAssetFullRefreshState implements AssetFullRefreshState {
  private attemptedAt: string | null = null;
  private inProgressAt: string | null = null;

  async read() {
    return { attemptedAt: this.attemptedAt, inProgressAt: this.inProgressAt };
  }

  async initialize(attemptedAt: string): Promise<boolean> {
    if (this.attemptedAt !== null) return false;
    this.attemptedAt = attemptedAt;
    return true;
  }

  async claim(input: {
    attemptedAt: string;
    intervalMs: number;
    staleAfterMs: number;
    force: boolean;
  }): Promise<"claimed" | "not-due" | "in-progress"> {
    const now = Date.parse(input.attemptedAt);
    const inProgress = this.inProgressAt === null
      ? Number.NaN
      : Date.parse(this.inProgressAt);
    if (
      this.inProgressAt !== null &&
      Number.isFinite(now) &&
      Number.isFinite(inProgress) &&
      now - inProgress < input.staleAfterMs
    ) {
      return "in-progress";
    }
    const previous = this.attemptedAt === null
      ? Number.NaN
      : Date.parse(this.attemptedAt);
    if (
      !input.force &&
      Number.isFinite(now) &&
      Number.isFinite(previous) &&
      now - previous < input.intervalMs
    ) {
      return "not-due";
    }
    this.attemptedAt = input.attemptedAt;
    this.inProgressAt = input.attemptedAt;
    return "claimed";
  }

  async start(attemptedAt: string): Promise<void> {
    this.attemptedAt = attemptedAt;
    this.inProgressAt = attemptedAt;
  }

  async finish(attemptedAt?: string): Promise<void> {
    if (attemptedAt === undefined || this.inProgressAt === attemptedAt) {
      this.inProgressAt = null;
    }
  }

  async clear(): Promise<void> {
    this.attemptedAt = null;
    this.inProgressAt = null;
  }
}

export class InMemoryFormalDailySettlements implements FormalDailySettlements {
  private settlements: FormalDailySettlement[] = [];

  async statusByAnchorKey(anchorKey: string) {
    return this.settlements.find((value) => value.anchor.key === anchorKey)?.status;
  }

  async list(): Promise<FormalDailySettlement[]> {
    return structuredClone(this.settlements);
  }

  async recordIfAbsent(settlement: FormalDailySettlement): Promise<boolean> {
    if (
      this.settlements.some(
        (existing) => existing.anchor.key === settlement.anchor.key,
      )
    ) {
      return false;
    }
    this.settlements = [structuredClone(settlement), ...this.settlements];
    return true;
  }
}

export class NotDueFormalDailySettlementRunner implements FormalDailySettlementRunner {
  async run() {
    return { outcome: "not-due" as const };
  }
}

export class InMemoryManualAssetRecords implements ManualAssetRecords {
  private records: ManualAssetRecord[] = [];
  constructor(
    private readonly sources: FakeAssetSources,
    private readonly cards: InMemoryAssetCardStore,
    private readonly dailySnapshots: InMemoryDailyAssetSnapshots,
    private readonly clock: Clock,
    private readonly resolveScope: (source: AssetSourceSummary) => Promise<void>,
    private readonly register: (source: AssetSourceSummary, now: string, enrollment?: CreateManualAssetSourceInput["enrollment"]) => Promise<void>,
  ) {}

  async create(input: CreateManualAssetSourceInput): Promise<void> {
    const sourceId = `test-manual-source-${(await this.sources.list()).length + 1}`;
    const capturedAt = this.clock.now().toISOString();
    const source: AssetSourceSummary = {
      id: sourceId,
      kind: "manual",
      label: input.label,
      manualAssetClass: input.manualAssetClass,
      investmentBookId: input.enrollment?.bookId,
      hasManualRecord: false,
      accountId: `manual:${sourceId}`,
      permissions: [],
      credentialReference: null,
      snapshot: {
        total: { amount: "0", currency: "CNY" },
        holdings: [],
        exchangeRates: [],
        syncedAt: capturedAt,
      },
      sync: {
        status: "current",
        lastSuccessfulAt: capturedAt,
        lastAttemptAt: capturedAt,
        error: null,
      },
    };
    await this.register(source, capturedAt, input.enrollment);
    const sources = [...(await this.sources.list()), source];
    await this.sources.replaceAll(sources);
    await this.cards.replaceAll([
      ...(await this.cards.list()),
      {
        id: `test-manual-card-${sourceId}`,
        kind: "asset",
        title: "手工资产记录",
        body: "每日记录资产总额",
        sourceId,
        span: 1,
      },
    ]);
  }

  async record(
    sourceId: string,
    input: ManualAssetRecordInput,
    previous?: unknown,
    resolveScope: (source: AssetSourceSummary) => void | Promise<void> = this.resolveScope,
  ): Promise<void> {
    const capturedAt = this.clock.now().toISOString();
    const sources = await this.sources.list();
    const source = sources.find((item) => item.id === sourceId);
    if (!source) throw new Error("资产来源不存在");
    if (source.kind !== "manual") {
      throw new Error("只有手工资产记录可以编辑今日总额");
    }
    assertManualAssetRecordsWritable(source);
    const current = this.records.find(row => row.sourceId === sourceId && row.day === input.day);
    if (!manualAssetRecordChange(current, previous, input, shanghaiDay(capturedAt))) return;
    const record: ManualAssetRecord = { sourceId, ...input, recordedAt: capturedAt };
    const note = input.note ?? current?.note;
    if (note) record.note = note;
    else delete record.note;
    this.records = [
      ...this.records.filter(
        (record) => record.sourceId !== sourceId || record.day !== input.day,
      ),
      record,
    ];
    const updated = await this.applyChange(sources, source, { day: input.day, record }, capturedAt);
    await resolveScope(updated);
  }

  private async applyChange(sources: AssetSourceSummary[], source: AssetSourceSummary, change: ManualTrendChange, capturedAt: string) {
    const latest = this.records
      .filter(row => row.sourceId === source.id)
      .toSorted((a, b) => b.day.localeCompare(a.day))[0] ?? null;
    const { updated, recordedToday, changes } = manualAssetUpdate(source, change, latest, capturedAt);
    const next = sources.map(item => item.id === source.id ? updated : item);
    await this.sources.replaceAll(next);
    if (recordedToday) await this.dailySnapshots.record(buildDailyAssetSnapshot(next, capturedAt, new Set()), true, source.id);
    for (const edit of changes) this.dailySnapshots.updateManualTrend(updated, edit, next);
    return updated;
  }

  async list(): Promise<ManualAssetRecord[]> { return this.listSync(); }

  listSync() {
    return this.records.toSorted((left, right) =>
      left.sourceId.localeCompare(right.sourceId) || right.day.localeCompare(left.day),
    );
  }

  async delete(sourceId: string, day: string, previous: unknown): Promise<void> {
    const sources = await this.sources.list();
    const source = sources.find((item) => item.id === sourceId);
    if (!source || source.kind !== "manual") throw new Error("只有手工资产记录可以删除");
    assertManualAssetRecordsWritable(source);
    const index = this.records.findIndex(
      (record) => record.sourceId === sourceId && record.day === day,
    );
    assertManualRecordCurrent(this.records[index], previous);
    if (index === -1) throw new InvalidManualAssetRecordError("指定日期没有手工资产记录");
    this.records.splice(index, 1);
    const updated = await this.applyChange(sources, source, { day, record: null }, this.clock.now().toISOString());
    await this.resolveScope(updated);
  }
}
