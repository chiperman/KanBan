import type { DatabaseSync } from "node:sqlite";
import { buildDailyAssetSnapshot, dailyTotals, manualDailySource, mergeDailyTrendObservation, shanghaiDay } from "@/domain/daily-asset-snapshots";
import { hasManualAssetRecord } from "@/domain/manual-asset-records";
import type { SqliteDashboardReadModel } from "@/server/persistence/sqlite-read-model";
import type { AssetSourceSummary, DailyAssetSnapshot, DailyAssetSourceSnapshot, DailyAssetTrendObservation, ImportedAssetSourceHistoryObservation, ManualAssetRecord } from "@/server/ports";

function observationValues(
  { capturedAt, complete, status, total }: Pick<DailyAssetSnapshot, "capturedAt" | "complete" | "status" | "total">,
) {
  return [
    capturedAt,
    Number(complete),
    status ?? (complete ? "complete" : "incomplete"),
    total.USD,
    total.CNY,
    total.HKD ?? null,
  ];
}

function snapshotValues(snapshot: DailyAssetSnapshot) {
  return [...observationValues(snapshot), JSON.stringify(snapshot.exchangeRates ?? [])];
}

const insertTrend = `
  INSERT INTO daily_asset_trend_observations (
    day, captured_at, complete, status, total_usd, total_cny, total_hkd,
    exchange_rates_json, source_scope_json
  ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
`;

const sourceColumns = `(
  day, source_id, label, kind, captured_at, complete, status, total_usd, total_cny,
  total_hkd, asset_class_totals_json
) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`;

const sourceInserts = {
  baseline: `INSERT OR IGNORE INTO daily_asset_source_snapshots ${sourceColumns}`,
  trend: `INSERT INTO daily_asset_source_trend_observations ${sourceColumns}
    ON CONFLICT(day, source_id) DO UPDATE SET
      label = excluded.label,
      kind = excluded.kind,
      captured_at = excluded.captured_at,
      complete = excluded.complete,
      status = excluded.status,
      total_usd = excluded.total_usd,
      total_cny = excluded.total_cny,
      total_hkd = excluded.total_hkd,
      asset_class_totals_json = excluded.asset_class_totals_json`,
};

/** 观测写入共用拥有者的连接；调用方负责事务，不在模块内部开启嵌套事务。 */
export class SqliteObservationStore {
  constructor(
    private readonly database: DatabaseSync,
    private readonly readModel: SqliteDashboardReadModel,
  ) {}

  private knownSourceScope(sourceIds: string[]): string[] {
    return [...new Set([
      ...this.readModel.listBookMemberSourcesSync().filter(hasManualAssetRecord).map(source => source.id),
      ...sourceIds,
    ])];
  }

  insertBaseline(snapshot: DailyAssetSnapshot): boolean {
    const inserted = this.database
      .prepare(`
        INSERT OR IGNORE INTO daily_asset_snapshots (
          day, captured_at, complete, status, total_usd, total_cny, total_hkd,
          exchange_rates_json
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      `)
      .run(snapshot.day, ...snapshotValues(snapshot)).changes > 0;
    if (inserted) this.writeSources("baseline", snapshot.day, snapshot.sources);
    return inserted;
  }

  private writeSources(
    target: keyof typeof sourceInserts,
    day: string,
    sources: DailyAssetSourceSnapshot[],
  ): void {
    const statement = this.database.prepare(sourceInserts[target]);
    for (const source of sources) {
      statement.run(
        day,
        source.sourceId,
        source.label,
        source.kind,
        ...observationValues(source),
        source.assetClassTotals === undefined
          ? null
          : JSON.stringify(source.assetClassTotals),
      );
    }
  }

  private replaceExpiredBaseline(snapshot: DailyAssetSnapshot): void {
    this.database
      .prepare(`
        UPDATE daily_asset_snapshots
        SET captured_at = ?, complete = ?, status = ?, total_usd = ?, total_cny = ?,
          total_hkd = ?, exchange_rates_json = ?
        WHERE day = ?
      `)
      .run(...snapshotValues(snapshot), snapshot.day);
    this.database
      .prepare("DELETE FROM daily_asset_source_snapshots WHERE day = ?")
      .run(snapshot.day);
    this.writeSources("baseline", snapshot.day, snapshot.sources);
  }

  upsertTrend(snapshot: DailyAssetTrendObservation): void {
    if (!snapshot.sources.length) {
      this.database.prepare("DELETE FROM daily_asset_trend_observations WHERE day = ?").run(snapshot.day);
      return;
    }
    // 与分项的冲突更新一致，同一来源只按最后一笔汇总。
    const byId = new Map(snapshot.sources.map(source => [source.sourceId, source]));
    this.database
      .prepare(`${insertTrend}
        ON CONFLICT(day) DO UPDATE SET
          captured_at = excluded.captured_at,
          complete = excluded.complete,
          status = excluded.status,
          total_usd = excluded.total_usd,
          total_cny = excluded.total_cny,
          total_hkd = excluded.total_hkd,
          exchange_rates_json = excluded.exchange_rates_json,
          source_scope_json = excluded.source_scope_json
      `)
      .run(
        snapshot.day,
        ...snapshotValues({ ...snapshot, ...dailyTotals([...byId.values()]) }),
        JSON.stringify(snapshot.sourceScope ?? this.knownSourceScope([...byId.keys()])),
      );
    this.database
      .prepare("DELETE FROM daily_asset_source_trend_observations WHERE day = ?")
      .run(snapshot.day);
    this.writeSources("trend", snapshot.day, snapshot.sources);
  }

  insertImportedHistory(
    observation: ImportedAssetSourceHistoryObservation,
  ): void {
    this.database
      .prepare(`
        INSERT INTO imported_asset_source_history_observations (
          source_id, day, label, kind, captured_at, complete, status,
          total_usd, total_cny, total_hkd
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `)
      .run(
        observation.sourceId,
        observation.day,
        observation.label,
        observation.kind,
        ...observationValues(observation),
      );
  }

  private trendRates(day: string, sourceId?: string): DailyAssetSnapshot["exchangeRates"] {
    const row = this.database.prepare(`
      SELECT exchange_rates_json FROM daily_asset_trend_observations
      WHERE day = ? AND (? IS NULL OR EXISTS (
        SELECT 1 FROM daily_asset_source_trend_observations WHERE day = ? AND source_id = ?
      ))
    `).get(day, sourceId ?? null, day, sourceId ?? null);
    return row && JSON.parse(row.exchange_rates_json as string);
  }

  recordSource(sourceId: string, capturedAt: string) {
    const sources = this.readModel.listSourcesSync(sourceId);
    this.record(buildDailyAssetSnapshot(sources, capturedAt, new Set([sourceId])), true);
  }

  recordManual(
    source: AssetSourceSummary,
    record: ManualAssetRecord,
    capturedAt: string,
  ): void {
    if (record.day === shanghaiDay(capturedAt)) {
      this.recordSource(source.id, capturedAt);
      return;
    }

    const rates = this.trendRates(record.day);
    const manualSource = manualDailySource(source, record, rates);
    if (!rates) {
      this.database.prepare(insertTrend).run(
        record.day,
        ...observationValues({ capturedAt: manualSource.capturedAt, ...dailyTotals([manualSource]) }),
        "[]",
        JSON.stringify(this.knownSourceScope([source.id])),
      );
    } else {
      // 补记资产明确了该日存在此来源；删除金额时仍保留范围，避免缺失被算成零。
      this.database.prepare(`UPDATE daily_asset_trend_observations
        SET source_scope_json = (SELECT json_group_array(value) FROM (
          SELECT value FROM json_each(source_scope_json) UNION SELECT ?
        )) WHERE day = ?`).run(source.id, record.day);
    }
    this.writeSources("trend", record.day, [manualSource]);
    if (rates) this.recalculateTrend(record.day);
  }

  updateExistingManualTrend(source: AssetSourceSummary, day: string, record: ManualAssetRecord | null) {
    if (record) {
      const rates = this.trendRates(day, source.id);
      if (!rates) return;
      this.writeSources("trend", day, [manualDailySource(source, record, rates)]);
    } else {
      const removed = this.database.prepare(
        "DELETE FROM daily_asset_source_trend_observations WHERE day = ? AND source_id = ?",
      ).run(day, source.id);
      if (!removed.changes) return;
    }
    this.recalculateTrend(day);
  }

  recalculate(
    day: string,
    tables: {
      snapshot: "daily_asset_snapshots" | "daily_asset_trend_observations";
      source: "daily_asset_source_snapshots" | "daily_asset_source_trend_observations";
    },
  ): void {
    const sources = this.readModel.dailySourceRows(day, tables.source);
    if (sources.length === 0) {
      this.database.prepare(`DELETE FROM ${tables.snapshot} WHERE day = ?`).run(day);
      return;
    }
    const { complete, status, total } = dailyTotals(sources);
    this.database
      .prepare(`
        UPDATE ${tables.snapshot}
        SET complete = ?, status = ?, total_usd = ?, total_cny = ?, total_hkd = ?
        WHERE day = ?
      `)
      .run(Number(complete), status, total.USD, total.CNY, total.HKD, day);
  }

  recalculateTrend(day: string): void {
    this.recalculate(day, {
      snapshot: "daily_asset_trend_observations",
      source: "daily_asset_source_trend_observations",
    });
  }

  record(snapshot: DailyAssetTrendObservation, createBaseline: boolean): void {
    const existing = this.readModel.listDailyAssetTrendObservationsSync(snapshot.day)[0];
    const merged = mergeDailyTrendObservation(existing, snapshot);
    if (createBaseline && merged.complete && merged.status === "complete") {
      const baseline = this.database.prepare("SELECT status FROM daily_asset_snapshots WHERE day = ?")
        .get(snapshot.day) as { status: string } | undefined;
      if (baseline === undefined) this.insertBaseline(merged);
      else if (baseline.status !== "complete") this.replaceExpiredBaseline(merged);
    }
    this.upsertTrend(merged);
  }
}
