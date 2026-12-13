import { randomUUID } from "node:crypto";
import { shanghaiDay } from "@/domain/daily-asset-snapshots";
import { assertManualAssetRecordNotFuture, assertManualRecordCurrent, InvalidManualAssetRecordError } from "@/domain/manual-asset-records";
import { applyLatestManualAssetRecord } from "./observations";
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

  createManual(input: CreateManualAssetSourceInput, capturedAt: string): void {
    const sourceId = randomUUID();
    const source: AssetSourceSummary = {
      id: sourceId,
      kind: "manual",
      label: input.label,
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

  recordManual(sourceId: string, input: ManualAssetRecordInput, capturedAt: string): void {
    const today = shanghaiDay(capturedAt);
    assertManualAssetRecordNotFuture(input.day, today);
    const source = this.readModel.sourceById(sourceId);
    if (!source) throw new Error("资产来源不存在");
    if (source.kind !== "manual") {
      throw new Error("只有手工资产记录可以编辑今日总额");
    }
    const record = { ...input, sourceId, recordedAt: capturedAt };
    this.manualRecords.upsert(record);
    const latest = this.readModel.latestManualRecord(sourceId);
    const updated = applyLatestManualAssetRecord(source, latest, capturedAt);
    this.data.writeManualDetails(updated);
    this.observations.recordManual(updated, record, capturedAt);
    if (record.day < today && latest?.day === record.day) {
      this.observations.updateExistingManualTrend(updated, today, latest);
    }
  }

  deleteManualRecord(sourceId: string, day: string, previous: unknown, capturedAt: string): void {
    const source = this.readModel.sourceById(sourceId);
    if (!source) throw new Error("资产来源不存在");
    if (source.kind !== "manual") {
      throw new Error("只有手工资产记录可以删除");
    }
    assertManualRecordCurrent(this.readModel.manualRecord(sourceId, day), previous);
    if (!this.manualRecords.delete(sourceId, day)) {
      throw new InvalidManualAssetRecordError("指定日期没有手工资产记录");
    }
    const latest = this.readModel.latestManualRecord(sourceId);
    const updated = applyLatestManualAssetRecord(source, latest, capturedAt);
    this.data.writeManualDetails(updated);
    const today = shanghaiDay(capturedAt);
    if (day !== today) this.observations.updateExistingManualTrend(updated, day, null);
    if (!latest || latest.day < day) this.observations.updateExistingManualTrend(updated, today, latest);
  }
}
