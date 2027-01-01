import { assertManualAssetRecordsWritable } from "@/domain/manual-asset-records";
import type { DatabaseSync } from "node:sqlite";
import { assertHistoryAccountBindings, preservesHistoryRecords, type SourceInvestmentHistory } from "@/domain/source-investment-history";
import { InvalidSourceInvestmentRecordError, isFundingBeforeOpening, type SourceInvestmentRecord, type SourceInvestmentRecordInput } from "@/domain/source-investment-records";
import type { SqliteDashboardReadModel } from "./sqlite-read-model";

/** 来源投资账本与导入历史共用原连接；调用方持有事务与输入解析。 */
export class SqliteSourceInvestmentStore {
  constructor(
    private readonly database: DatabaseSync,
    private readonly readModel: SqliteDashboardReadModel,
  ) {}

  insertRecord(record: SourceInvestmentRecord): void {
    this.database.prepare("INSERT INTO source_investment_records (id, source_id, day, kind, amount, currency, recorded_at) VALUES (?, ?, ?, ?, ?, ?, ?)")
      .run(record.id, record.sourceId, record.day, record.kind, record.amount, record.currency, record.recordedAt);
  }

  private sourceStatus(sourceId: string) {
    return this.database.prepare("SELECT kind, lifecycle FROM asset_sources WHERE id = ?").get(sourceId) as
      { kind: string; lifecycle?: string } | undefined;
  }

  private requireManualSource(sourceId: string): void {
    const source = this.sourceStatus(sourceId);
    if (!source) throw new InvalidSourceInvestmentRecordError("资产来源不存在");
    if (source.kind !== "manual") throw new InvalidSourceInvestmentRecordError("只有手工资产来源可以维护手动记账记录");
    assertManualAssetRecordsWritable(source);
  }

  saveRecord(sourceId: string, record: SourceInvestmentRecordInput, capturedAt: string): void {
    this.requireManualSource(sourceId);
    const existing = this.readModel.listSourceInvestmentRecordsSync(sourceId);
    const other = this.database.prepare("SELECT source_id FROM source_investment_records WHERE id = ?").get(record.id) as { source_id: string } | undefined;
    if (other && other.source_id !== sourceId) throw new InvalidSourceInvestmentRecordError("记录 ID 属于其他来源");
    const unchanged = existing.find(row => row.id === record.id);
    if (unchanged && ["day", "kind", "amount", "currency"].every(key => unchanged[key as keyof SourceInvestmentRecord] === record[key as keyof SourceInvestmentRecordInput])) return;
    const remaining = existing.filter(row => row.id !== record.id);
    const history = this.readModel.getSourceInvestmentHistory(sourceId);
    if (history && record.currency !== history.currency) throw new InvalidSourceInvestmentRecordError("来源投资记录币种与导入历史不一致");
    if (history && isFundingBeforeOpening(record, history.openingInvestment.day)) throw new InvalidSourceInvestmentRecordError("资金记录不能早于导入历史期初日期");
    if (remaining.some(row => row.currency !== record.currency)) throw new InvalidSourceInvestmentRecordError("同一来源投资记录币种必须一致");
    if (record.kind === "opening") {
      if (history) throw new InvalidSourceInvestmentRecordError("已有导入历史，不能新增期初本金");
      if (remaining.some(row => row.kind === "opening" || isFundingBeforeOpening(row, record.day))) throw new InvalidSourceInvestmentRecordError("期初本金必须唯一且不晚于其他资金记录");
    } else if (remaining.some(row => row.kind === "opening" && isFundingBeforeOpening(record, row.day))) {
      throw new InvalidSourceInvestmentRecordError("资金记录不能早于期初本金");
    }
    if (record.kind === "valuation" && remaining.some(row => row.kind === "valuation" && row.day === record.day)) throw new InvalidSourceInvestmentRecordError("同日资产金额只能记录一次");
    this.database.prepare("INSERT INTO source_investment_records (id, source_id, day, kind, amount, currency, recorded_at) VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET day = excluded.day, kind = excluded.kind, amount = excluded.amount, currency = excluded.currency, recorded_at = excluded.recorded_at")
      .run(record.id, sourceId, record.day, record.kind, record.amount, record.currency, capturedAt);
  }

  deleteRecord(sourceId: string, id: string): void {
    this.requireManualSource(sourceId);
    const result = this.database.prepare("DELETE FROM source_investment_records WHERE source_id = ? AND id = ?").run(sourceId, id);
    if (!result.changes) throw new InvalidSourceInvestmentRecordError("来源投资记录不存在");
  }

  writeHistory(history: SourceInvestmentHistory): void {
    this.database.prepare("INSERT INTO asset_source_investment_histories (source_id, payload_json) VALUES (?, ?) ON CONFLICT(source_id) DO UPDATE SET payload_json = excluded.payload_json")
      .run(history.sourceId, JSON.stringify(history));
  }

  previewHistory(history: SourceInvestmentHistory) {
    const source = this.sourceStatus(history.sourceId);
    if (source?.kind !== "manual" && source?.kind !== "longbridge") throw new Error("导入目标来源身份不匹配，请选择手工来源或长桥账户");
    assertManualAssetRecordsWritable(source);
    const histories = this.readModel.listSourceInvestmentHistories();
    assertHistoryAccountBindings([...histories, history]);
    const local = this.readModel.listSourceInvestmentRecordsSync(history.sourceId);
    if (local.some(record => record.kind === "opening" || record.currency !== history.currency || isFundingBeforeOpening(record, history.openingInvestment.day))) throw new Error("导入历史与已有手工记录期初、币种或日期冲突");
    const old = histories.find(row => row.sourceId === history.sourceId);
    if (old) {
      if (!preservesHistoryRecords(old, history)) throw new Error("导入包含期初或历史覆盖、删除冲突");
      if (old.records.length === history.records.length) return { imported: false, history: old };
    }
    return { imported: true, history };
  }

  importHistory(history: SourceInvestmentHistory): { imported: boolean; records: number } {
    const plan = this.previewHistory(history);
    if (plan.imported) this.writeHistory(plan.history);
    return { imported: plan.imported, records: plan.history.records.length };
  }
}
