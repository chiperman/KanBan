import { bookCategory } from "@/domain/account-portfolio";
import type { InvestmentBookId } from "@/domain/source-investment-book";
import { isPersistedAssetSourceKind } from "@/domain/asset-source-kinds";
import { normalizeIgnoredAssetKeys, withEffectiveEvmSnapshot } from "@/domain/evm-token-preferences";
import type { BookMemberSource } from "@/domain/investment-books";
import { normalizedSourceBookId } from "@/domain/source-investment-book";
import { normalizeAssetSyncState } from "@/server/asset-sync-diagnostics";
import type { SqliteRow } from "@/server/persistence/contracts";
import { migrateAssetSource } from "@/server/persistence/migrations";
import type { AssetSourceSummary, ManualAssetClass, ManualAssetRecord, SourceConnection } from "@/server/ports";
import type { DatabaseSync, SQLOutputValue } from "node:sqlite";

const sourceQuery = `SELECT s.*, p.included FROM asset_sources s
  LEFT JOIN account_inclusion p ON p.source_id = s.id`;

function decodeSourceKind(kind: unknown) {
  if (!isPersistedAssetSourceKind(kind)) throw new Error("资产来源类型无效或不受支持");
  return kind;
}

function decodeConnection(row: Record<string, SQLOutputValue>): SourceConnection {
  return {
    id: row.id as string,
    kind: decodeSourceKind(row.kind),
    accountId: row.account_id as string,
    credentialReference: typeof row.credential_reference === "string" ? row.credential_reference : null,
    ...(row.lifecycle === null ? {} : { lifecycle: row.lifecycle as "connected" | "disconnected" }),
  };
}

function decodeSource(row: SqliteRow, snapshot: SqliteRow, sync: SqliteRow): AssetSourceSummary {
  const unrecognizedEvmTokens = JSON.parse(
    (snapshot.unrecognized_evm_tokens_json as string | null) ?? "[]",
  );
  return withEffectiveEvmSnapshot(migrateAssetSource({
    ...decodeConnection(row),
    ...(row.included == null ? {} : {
      portfolio: { category: bookCategory(row.investment_book_id as InvestmentBookId | null), included: row.included === 1 },
    }),
    investmentBookId: row.investment_book_id ?? null,
    label: row.label as string,
    ...(typeof row.display_name === "string"
      ? { displayName: row.display_name }
      : {}),
    permissions: JSON.parse(row.permissions_json as string),
    ignoredAssetKeys: normalizeIgnoredAssetKeys(JSON.parse((row.ignored_asset_keys_json as string | null) ?? "[]")),
    includedAssetKeys: normalizeIgnoredAssetKeys(JSON.parse((row.included_asset_keys_json as string | null) ?? "[]")),
    ...(row.kind === "manual" ? {
      hasManualRecord: row.has_manual_record !== 0,
      ...(typeof row.manual_asset_class === "string" ? { manualAssetClass: row.manual_asset_class as ManualAssetClass } : {}),
    } : {}),
    snapshot: {
      total: {
        amount: snapshot.total_amount as string,
        currency: snapshot.total_currency as string,
      },
      ...(snapshot.longbridge_valuation_json == null
        ? {}
        : { longbridgeValuation: JSON.parse(snapshot.longbridge_valuation_json as string) }),
      holdings: JSON.parse(snapshot.holdings_json as string),
      ...(unrecognizedEvmTokens.length === 0
        ? {}
        : { unrecognizedEvmTokens }),
      exchangeRates: JSON.parse(snapshot.exchange_rates_json as string),
      ...(snapshot.coverage_json === null
        ? {}
        : {
            coverage: JSON.parse(snapshot.coverage_json as string),
          }),
      syncedAt: snapshot.synced_at as string,
    },
    sync: normalizeAssetSyncState({
      status: sync.status as "current" | "expired",
      lastSuccessfulAt: sync.last_successful_at as string,
      lastAttemptAt: sync.last_attempt_at as string,
      error: sync.error as string | null,
      ...(sync.failed_mode === null
        ? {}
        : { failedMode: sync.failed_mode as "all" | "prices" | "holdings" }),
      ...(sync.diagnostic_json === null
        ? {}
        : { diagnostic: JSON.parse(sync.diagnostic_json as string) }),
      ...(sync.recent_attempts_json === "[]" ? {} : {
        recentAttempts: JSON.parse((sync.recent_attempts_json as string | null) ?? "[]"),
      }),
    }),
  }));
}

/** SQLite 来源资料与手工记录查询；不承担写入或事务。 */
export class SqliteSourceReadStore {
  constructor(private readonly database: DatabaseSync) {}

  listSourceConnections() {
    return this.database.prepare(
      "SELECT id, kind, account_id, credential_reference, lifecycle FROM asset_sources ORDER BY position",
    ).all().map(decodeConnection);
  }

  sourceKind(id: string) {
    const row = this.database.prepare("SELECT kind FROM asset_sources WHERE id = ?").get(id);
    return row === undefined ? undefined : decodeSourceKind(row.kind);
  }

  sourceById(id: string) {
    const row = this.database.prepare(sourceQuery + " WHERE s.id = ?").get(id) as SqliteRow | undefined;
    if (!row) return undefined;
    const snapshot = this.database.prepare("SELECT * FROM asset_source_snapshots WHERE source_id = ?").get(id) as SqliteRow | undefined;
    const sync = this.database.prepare("SELECT * FROM asset_source_sync_states WHERE source_id = ?").get(id) as SqliteRow | undefined;
    if (!snapshot || !sync) throw new Error("资产来源缺少快照或同步状态");
    return decodeSource(row, snapshot, sync);
  }

  listBookMemberSourcesSync(): BookMemberSource[] {
    const rows = this.database.prepare(`
      SELECT source.id, source.kind, source.label, source.has_manual_record, source.investment_book_id, source.manual_asset_class,
             source.lifecycle, snapshot.synced_at, sync.source_id AS sync_id
      FROM asset_sources AS source
      LEFT JOIN asset_source_snapshots AS snapshot ON snapshot.source_id = source.id
      LEFT JOIN asset_source_sync_states AS sync ON sync.source_id = source.id
      ORDER BY source.position
    `).all();
    return rows.map(row => {
      if (typeof row.synced_at !== "string" || row.sync_id === null) throw new Error("资产来源缺少快照或同步状态");
      const kind = decodeSourceKind(row.kind);
      const { lifecycle } = row;
      const source = {
        id: row.id as string,
        kind,
        label: row.label as string,
        hasManualRecord: row.has_manual_record !== 0,
        ...((lifecycle === "connected" || lifecycle === "disconnected") && { lifecycle } as const),
        investmentBookId: row.investment_book_id as BookMemberSource["investmentBookId"],
        ...(row.kind === "manual" && typeof row.manual_asset_class === "string"
          ? { manualAssetClass: row.manual_asset_class as ManualAssetClass } : {}),
        snapshot: { syncedAt: row.synced_at },
      };
      return { ...source, investmentBookId: normalizedSourceBookId(source) };
    });
  }

  listSourcesSync(detailSourceId?: string): AssetSourceSummary[] {
    const rows = this.database
      .prepare(sourceQuery + " ORDER BY s.position")
      .all() as SqliteRow[];
    // 保留全局汇率与注册元数据，但详情查询不解码无关来源持仓。
    const snapshots = this.database.prepare(detailSourceId === undefined
      ? "SELECT * FROM asset_source_snapshots"
      : "SELECT source_id, total_amount, total_currency, synced_at, exchange_rates_json, longbridge_valuation_json, CASE WHEN source_id = ? THEN holdings_json ELSE '[]' END AS holdings_json, CASE WHEN source_id = ? THEN unrecognized_evm_tokens_json ELSE '[]' END AS unrecognized_evm_tokens_json, CASE WHEN source_id = ? THEN coverage_json ELSE NULL END AS coverage_json FROM asset_source_snapshots")
      .all(...(detailSourceId === undefined ? [] : [detailSourceId, detailSourceId, detailSourceId])) as SqliteRow[];
    const snapshotMap = new Map(snapshots.map((row) => [row.source_id, row]));
    const syncMap = new Map((this.database.prepare("SELECT * FROM asset_source_sync_states").all() as SqliteRow[]).map((row) => [row.source_id, row]));
    return rows.map((row) => {
      const snapshot = snapshotMap.get(row.id)!;
      const sync = syncMap.get(row.id)!;
      return decodeSource(row, snapshot, sync);
    });
  }

  listManualAssetRecordsSync(query?: { sourceId: string; day?: string; latestOnly?: boolean }): ManualAssetRecord[] {
    const params = query ? [query.sourceId] : [];
    if (query?.day !== undefined) params.push(query.day);
    const rows = this.database
      .prepare(`
        SELECT source_id, day, amount, currency, recorded_at, note
        FROM manual_asset_records
        ${query ? "WHERE source_id = ?" : ""}
        ${query?.day === undefined ? "" : "AND day = ?"}
        ORDER BY source_id, day DESC
        ${query?.latestOnly ? "LIMIT 1" : ""}
      `)
      .all(...params) as SqliteRow[];
    return rows.map((row) => ({
      sourceId: row.source_id as string,
      day: row.day as string,
      amount: row.amount as string,
      currency: row.currency as ManualAssetRecord["currency"],
      recordedAt: row.recorded_at as string,
      ...(typeof row.note === "string" && row.note ? { note: row.note } : {}),
    }));
  }
}
