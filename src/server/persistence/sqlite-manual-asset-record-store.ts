import type { DatabaseSync } from "node:sqlite";
import type { ManualAssetRecord } from "@/server/ports";

const insertRecord = `
  INSERT INTO manual_asset_records (source_id, day, amount, currency, recorded_at, note)
  VALUES (?, ?, ?, ?, ?, ?)
`;

function values(record: ManualAssetRecord) {
  return [record.sourceId, record.day, record.amount, record.currency, record.recordedAt, record.note ?? null];
}

/** 手工资产原始记录写入模块；来源校验、快照派生与事务边界由调用方持有。 */
export class SqliteManualAssetRecordStore {
  constructor(private readonly database: DatabaseSync) {}

  insertAll(records: readonly ManualAssetRecord[]): void {
    if (records.length === 0) return;
    const statement = this.database.prepare(insertRecord);
    for (const record of records) statement.run(...values(record));
  }

  upsert(record: ManualAssetRecord): void {
    this.database.prepare(`
      ${insertRecord}
      ON CONFLICT(source_id, day) DO UPDATE SET
        amount = excluded.amount,
        currency = excluded.currency,
        recorded_at = excluded.recorded_at,
        note = COALESCE(excluded.note, manual_asset_records.note)
    `).run(...values(record));
  }

  delete(sourceId: string, day: string): boolean {
    return this.database
      .prepare(
        "DELETE FROM manual_asset_records WHERE source_id = ? AND day = ?",
      )
      .run(sourceId, day).changes > 0;
  }
}
