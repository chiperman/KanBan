import type { DatabaseSync } from "node:sqlite";
import { buildDailyAssetSnapshot, sourceSnapshot, dailyTotals, manualDailySource, mergeDailyTrendObservation } from "@/domain/daily-asset-snapshots";
import { hasManualAssetRecord } from "@/domain/manual-asset-records";
import type { SqliteDashboardReadModel } from "@/server/persistence/sqlite-read-model";
import type { AssetSourceSummary, DailyAssetSnapshot, DailyAssetSourceSnapshot, DailyAssetTrendObservation, ImportedAssetSourceHistoryObservation } from "@/server/ports";
import type { ManualTrendChange } from "./observations";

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
      asset_class_totals_json = excluded.asset_class_totals_json
    WHERE (label, kind, captured_at, complete, status, total_usd, total_cny, total_hkd, asset_class_totals_json)
      IS NOT (excluded.label, excluded.kind, excluded.captured_at, excluded.complete, excluded.status,
              excluded.total_usd, excluded.total_cny, excluded.total_hkd, excluded.asset_class_totals_json)`,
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
    const sources = [...byId.values()];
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
        ...snapshotValues({ ...snapshot, ...dailyTotals(sources) }),
        JSON.stringify(snapshot.sourceScope ?? this.knownSourceScope([...byId.keys()])),
      );
    // 合并汇率也可能补齐其他来源，以最终分项集合为准，不能只写本次刷新的来源。
    this.database.prepare(`
      DELETE FROM daily_asset_source_trend_observations
      WHERE day = ? AND source_id NOT IN (SELECT value FROM json_each(?))
    `).run(snapshot.day, JSON.stringify([...byId.keys()]));
    this.writeSources("trend", snapshot.day, sources);
  }

  writeImportedHistory(
    rows: readonly ImportedAssetSourceHistoryObservation[], mode: "restore" | "import",
  ): void {
    if (!rows.length) return;
    const insert = this.database.prepare(`
      INSERT INTO imported_asset_source_history_observations (
        label, kind, captured_at, complete, status, total_usd, total_cny, total_hkd,
        crypto_history_json, source_id, day
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    const upgrade = this.database.prepare(`
      UPDATE imported_asset_source_history_observations
      SET label = ?, kind = ?, captured_at = ?, complete = ?, status = ?,
          total_usd = ?, total_cny = ?, total_hkd = ?, crypto_history_json = ?
      WHERE source_id = ? AND day = ? AND crypto_history_json IS NOT NULL
    `);
    for (const row of rows) {
      const statement = mode === "import" && row.cryptoHistory?.prior ? upgrade : insert;
      const { changes } = statement.run(
        row.label, row.kind, ...observationValues(row),
        row.cryptoHistory ? JSON.stringify(row.cryptoHistory) : null, row.sourceId, row.day,
      );
      if (changes !== 1) throw new Error("来源历史写入数量不一致");
    }
  }

  private trendRates(day: string): DailyAssetSnapshot["exchangeRates"] {
    const row = this.database.prepare("SELECT exchange_rates_json FROM daily_asset_trend_observations WHERE day = ?").get(day);
    return row && JSON.parse(row.exchange_rates_json as string);
  }

  recordSource(sourceId: string, capturedAt: string) {
    const sources = this.readModel.listSourcesSync(sourceId);
    this.record(buildDailyAssetSnapshot(sources, capturedAt, new Set([sourceId])), true);
  }

  revalueWallet(source: AssetSourceSummary, day: string) {
    const rates = this.trendRates(day);
    if (!rates || !this.database.prepare(
      "SELECT 1 FROM daily_asset_source_trend_observations WHERE day = ? AND source_id = ?",
    ).get(day, source.id)) return;
    // 关注范围变化后，旧范围的完整金额不能继续覆盖新范围的缺价状态。
    const observation = sourceSnapshot(source, day, rates);
    this.writeSources("trend", day, [observation]);
    this.recalculateTrend(day);
  }

  updateManualTrend(source: AssetSourceSummary, { day, record }: ManualTrendChange) {
    if (!record) {
      const removed = this.database.prepare(
        "DELETE FROM daily_asset_source_trend_observations WHERE day = ? AND source_id = ?",
      ).run(day, source.id);
      if (removed.changes) this.recalculateTrend(day);
      return;
    }

    const rates = this.trendRates(day);
    // 只有原记录日可新建观测，沿用余额只能更新已有的观测。
    if (!rates && day !== record.day) return;
    const manualSource = manualDailySource(source, record, rates);
    if (!rates) {
      this.database.prepare(insertTrend).run(
        day,
        ...observationValues({ capturedAt: manualSource.capturedAt, ...dailyTotals([manualSource]) }),
        "[]",
        JSON.stringify(this.knownSourceScope([source.id])),
      );
    } else {
      this.database.prepare(`UPDATE daily_asset_trend_observations
        SET source_scope_json = json_insert(source_scope_json, '$[#]', ?)
        WHERE day = ? AND source_scope_json IS NOT NULL
          AND NOT EXISTS (SELECT 1 FROM json_each(source_scope_json) WHERE value = ?)`).run(source.id, day, source.id);
    }
    this.writeSources("trend", day, [manualSource]);
    if (rates) this.recalculateTrend(day);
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
