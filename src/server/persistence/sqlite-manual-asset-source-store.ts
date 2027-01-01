import { randomUUID } from "node:crypto";
import { assertManualAssetRecordsWritable, assertManualRecordCurrent, InvalidManualAssetRecordError } from "@/domain/manual-asset-records";
import { manualAssetUpdate, type ManualTrendChange } from "./observations";
import type { SqliteDashboardReadModel } from "./sqlite-read-model";
import type { SqliteObservationStore } from "./sqlite-observation-store";
import type { AssetSourceSummary, CreateManualAssetSourceInput, ManualAssetRecordInput } from "@/server/ports";
import type { SqliteAssetCardStore } from "./sqlite-asset-card-store";
import type { SqliteManualAssetRecordStore } from "./sqlite-manual-asset-record-store";
import type { SqliteAssetSourceDataStore } from "./sqlite-asset-source-data-store";

/** 手工来源与记录派生写入模块；跨表事务由调用方统一控制。 */
export class SqliteManualAssetSourceStore {
  constructor(
    private readonly readModel: SqliteDashboardReadModel,
    private readonly observations: SqliteObservationStore,
    private readonly cards: SqliteAssetCardStore,
    private readonly manualRecords: SqliteManualAssetRecordStore,
    private readonly data: SqliteAssetSourceDataStore,
  ) {}

  createManual(input: CreateManualAssetSourceInput, capturedAt: string,
    register?: (source: AssetSourceSummary) => void): void {
    const sourceId = randomUUID();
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
    register?.(source);
    this.data.insert(source, this.data.count());
    this.cards.append(
      {
        id: randomUUID(),
        kind: "asset",
        title: "手工资产记录",
        body: "每日记录资产总额",
        sourceId,
        span: 1,
      },
    );
  }

  private applyChange(source: AssetSourceSummary, change: ManualTrendChange, capturedAt: string) {
    const latest = this.readModel.latestManualRecord(source.id);
    const { updated, recordedToday, changes } = manualAssetUpdate(source, change, latest, capturedAt);
    this.data.writeManualDetails(updated);
    if (recordedToday) this.observations.recordSource(source.id, capturedAt);
    for (const edit of changes) this.observations.updateManualTrend(updated, edit);
  }

  requireWritableSource(sourceId: string): AssetSourceSummary {
    const source = this.readModel.sourceById(sourceId);
    if (!source) throw new InvalidManualAssetRecordError("资产来源不存在");
    if (source.kind !== "manual") throw new InvalidManualAssetRecordError("请选择手工资产来源");
    assertManualAssetRecordsWritable(source);
    return source;
  }

  recordManual(source: AssetSourceSummary, input: ManualAssetRecordInput, capturedAt: string): void {
    const record = { ...input, sourceId: source.id, recordedAt: capturedAt };
    this.manualRecords.upsert(record);
    this.applyChange(source, { day: record.day, record }, capturedAt);
  }

  deleteManualRecord(source: AssetSourceSummary, day: string, previous: unknown, capturedAt: string): void {
    assertManualRecordCurrent(this.readModel.manualRecord(source.id, day), previous);
    if (!this.manualRecords.delete(source.id, day)) {
      throw new InvalidManualAssetRecordError("指定日期没有手工资产记录");
    }
    this.applyChange(source, { day, record: null }, capturedAt);
  }
}
