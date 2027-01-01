import { marketCloseHistory } from "./sqlite-longbridge-daily-assets";
import { preferSourceHistory } from "@/domain/source-history-projection";
import type { AssetExchangeRate } from "@/domain/assets";
import { hasAllDailyAmounts, hasDailyAmount } from "@/domain/daily-asset-snapshots";
import { manualSourceTrendEntries, sourceTrendEntries } from "@/domain/daily-trend-observations";
import { manualTrendOpeningDay, type ManualAssetRecord } from "@/domain/manual-asset-records";
import { migrateDailyObservation } from "@/server/persistence/migrations";
import type { SqliteRow } from "@/server/persistence/contracts";
import type { SourceHistoryQuery, DailyAssetSnapshot, DailyAssetSourceSnapshot, DailyAssetTrendObservation, ImportedAssetSourceHistoryObservation } from "@/server/ports";
import type { DatabaseSync } from "node:sqlite";

type DailyObservationTable = "daily_asset_snapshots" | "daily_asset_trend_observations";
type DailySourceTable = "daily_asset_source_snapshots" | "daily_asset_source_trend_observations";

function observationFilters(query?: SourceHistoryQuery, day?: string | readonly string[]) {
  const conditions: string[] = [];
  const args: string[] = [];
  if (typeof day === "string") { conditions.push("day = ?"); args.push(day); }
  else if (day) { conditions.push("day IN (SELECT value FROM json_each(?))"); args.push(JSON.stringify(day)); }
  if (query) { conditions.push("source_id = ?"); args.push(query.sourceId); }
  if (query?.from) { conditions.push("day >= ?"); args.push(query.from); }
  if (query?.to) { conditions.push("day <= ?"); args.push(query.to); }
  return { where: conditions.length ? " WHERE " + conditions.join(" AND ") : "", args };
}

function observationTotal(row: SqliteRow) {
  return {
    USD: row.total_usd as string | null,
    CNY: row.total_cny as string | null,
    HKD: row.total_hkd as string | null,
  };
}

function observationFields(row: SqliteRow) {
  return {
    capturedAt: row.captured_at as string,
    complete: row.complete === 1,
    status: row.status as "complete" | "incomplete" | "expired",
    total: observationTotal(row),
  };
}

function sourceFields(row: SqliteRow) {
  return {
    sourceId: row.source_id as string,
    label: row.label as string,
    kind: row.kind as string,
    ...observationFields(row),
  };
}

/** SQLite 每日观测查询与行解码；不承担写入或事务。 */
export class SqliteObservationReadStore {
  constructor(private readonly database: DatabaseSync) {}

  dailySourceRows(day: string, table: DailySourceTable = "daily_asset_source_snapshots") {
    const rows = this.database.prepare(`
      SELECT source_id, label, kind, captured_at, complete, status, total_usd, total_cny, total_hkd
      FROM ${table}
      WHERE day = ?
      ORDER BY rowid
    `).all(day) as SqliteRow[];
    return rows.map(sourceFields);
  }

  listDailyAssetSnapshotsSync(day?: string): DailyAssetSnapshot[] {
    return this.listDailyObservationsSync("daily_asset_snapshots", "daily_asset_source_snapshots", day);
  }

  listDailyAssetTrendObservationsSync(day?: string | readonly string[]): DailyAssetTrendObservation[] {
    return this.listDailyObservationsSync("daily_asset_trend_observations", "daily_asset_source_trend_observations", day);
  }

  listImportedSourceHistoryObservationsSync(includeCloses = true) {
    const history = this.importedHistory();
    return includeCloses ? [...history, ...marketCloseHistory(this.database)] : history;
  }

  private importedHistory(query?: SourceHistoryQuery): ImportedAssetSourceHistoryObservation[] {
    const { where, args } = observationFilters(query);
    const rows = this.database.prepare(`
      SELECT * FROM imported_asset_source_history_observations
      ${where} ${query ? "AND (kind = 'longbridge' OR crypto_history_json IS NOT NULL)" : ""}
      ORDER BY day, source_id
    `).all(...args) as SqliteRow[];
    return rows.map(row => ({ day: row.day as string, ...sourceFields(row),
      ...(row.crypto_history_json && { cryptoHistory: JSON.parse(row.crypto_history_json as string) }),
    }));
  }

  sourceTrend(query: SourceHistoryQuery, records: ManualAssetRecord[], closes: ImportedAssetSourceHistoryObservation[]) {
    const first = records.at(-1);
    if (first) {
      const opening = manualTrendOpeningDay(records, query.from);
      const start = query.from && query.from > first.day ? query.from : first.day;
      const rows = this.database.prepare(`
        SELECT d.day, d.exchange_rates_json, s.total_usd, s.total_cny, s.total_hkd
        FROM daily_asset_trend_observations d
        LEFT JOIN daily_asset_source_trend_observations s ON s.day = d.day AND s.source_id = ?
        WHERE (d.day >= ? ${query.to ? "AND d.day <= ?" : ""}) ${opening ? "OR d.day = ?" : ""}
        ORDER BY d.day
      `).all(query.sourceId, start, ...(query.to ? [query.to] : []), ...(opening ? [opening] : [])) as SqliteRow[];
      return manualSourceTrendEntries(records, rows.map(row => ({
        day: row.day as string,
        total: observationTotal(row),
        rates: () => JSON.parse(row.exchange_rates_json as string),
      })));
    }
    const { where, args } = observationFilters(query);
    const rows = this.database.prepare(`
      SELECT day, source_id, label, kind, captured_at, complete, status, total_usd, total_cny, total_hkd
      FROM daily_asset_source_trend_observations ${where}
    `).all(...args) as SqliteRow[];
    const byDay = new Map<string, DailyAssetSourceSnapshot>(rows.map(row => [row.day as string, sourceFields(row)]));
    for (const row of [...this.importedHistory(query), ...closes]) {
      if ((query.from && row.day < query.from) || (query.to && row.day > query.to)) continue;
      const selected = preferSourceHistory(row, byDay.get(row.day));
      if (selected) byDay.set(row.day, selected);
    }

    const days: string[] = [];
    for (const [day, { total }] of byDay) {
      if (hasDailyAmount(total) && !hasAllDailyAmounts(total)) days.push(day);
    }
    const rates = new Map<string, AssetExchangeRate[]>();
    if (days.length) {
      const filter = observationFilters(undefined, days);
      const rows = this.database.prepare(`
        SELECT day, exchange_rates_json FROM daily_asset_trend_observations ${filter.where}
      `).all(...filter.args);
      for (const row of rows) rates.set(row.day as string, JSON.parse(row.exchange_rates_json as string));
    }
    return sourceTrendEntries(byDay, rates);
  }

  firstSourceObservationDay(sourceId: string, firstClose?: string): string | undefined {
    const row = this.database.prepare(`
      SELECT MIN(day) AS day FROM (
        SELECT MIN(day) AS day FROM daily_asset_source_trend_observations WHERE source_id = ?
        UNION ALL
        SELECT MIN(day) AS day FROM imported_asset_source_history_observations
        WHERE source_id = ? AND (kind = 'longbridge' OR crypto_history_json IS NOT NULL)
      )
    `).get(sourceId, sourceId);
    return typeof row?.day === "string" && (!firstClose || row.day < firstClose) ? row.day : firstClose;
  }

  private listDailyObservationsSync(
    snapshotTable: DailyObservationTable,
    sourceTable: DailySourceTable,
    day?: string | readonly string[],
  ): DailyAssetTrendObservation[] {
    const { where, args } = observationFilters(undefined, day);
    const rows = this.database.prepare("SELECT * FROM " + snapshotTable + where + " ORDER BY day").all(...args) as SqliteRow[];
    const children = this.database.prepare("SELECT * FROM " + sourceTable + where + " ORDER BY day, source_id")
      .all(...args) as SqliteRow[];
    const byDay = new Map<string, SqliteRow[]>();
    for (const child of children) {
      const items = byDay.get(child.day as string) ?? [];
      items.push(child); byDay.set(child.day as string, items);
    }
    return rows.map((row) => migrateDailyObservation({
      day: row.day as string,
      ...observationFields(row),
      exchangeRates: JSON.parse((row.exchange_rates_json as string | null) ?? "[]"),
      ...(typeof row.source_scope_json === "string"
        ? { sourceScope: JSON.parse(row.source_scope_json) as string[] } : {}),
      ...(typeof row.paused_manual_source_ids_json === "string"
        ? { pausedManualSourceIds: JSON.parse(row.paused_manual_source_ids_json) as string[] } : {}),
      sources: (byDay.get(row.day as string) ?? []).map((source) => ({
        ...sourceFields(source),
        ...(source.asset_class_totals_json === null ? {} : {
          assetClassTotals: JSON.parse(source.asset_class_totals_json as string),
        }),
      })),
    }));
  }
}
