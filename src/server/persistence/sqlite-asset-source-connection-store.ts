import { isEvmWatchSourceKind } from "@/domain/asset-source-kinds";
import { assertCheckedBindings, assertNewSource } from "../source-identity";
import { walletRefresh } from "@/server/valuation-scope";
import { verifyNewAccount } from "../../../plugins/sdk/longbridge-binding";
import { isIsoInstant, isRecord } from "@/shared/guards";
import { randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import { compareObservationTimes } from "@/domain/asset-history";
import { isLongbridgeAccountIdentity, isLongbridgeExternalReference, parseConnection, parseStoredConnection, sameAccount, type LongbridgeAccountIdentity, type LongbridgeConnectionState, type LongbridgeTransportStatus } from "@/server/asset-sources/longbridge-connection";
import type { SqliteRow } from "./contracts";
import { compactPositions } from "./sqlite-position-compaction";
import type { SourceAuthorizationResult, SourceConnectionKind } from "./source-record";
import { connectedSourceKind } from "./source-record";
import type { SqliteAssetCardStore } from "./sqlite-asset-card-store";
import type { SqliteAssetSourceDataStore } from "./sqlite-asset-source-data-store";
import type { SqliteDashboardReadModel } from "./sqlite-read-model";
import type { SqliteObservationStore } from "./sqlite-observation-store";
import type { SqliteMetadataStore } from "./sqlite-metadata-store";
import type { AssetSourceSummary, Card, SourceConnection } from "@/server/ports";
import type { AssetSourceExternalCleanup } from "./contracts";

const EXTERNAL_CLEANUP_PREFIX = "asset_source_external_cleanup:";

function parseExternalCleanup(value: string, key: string): AssetSourceExternalCleanup {
  const parsed: unknown = JSON.parse(value);
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    throw new Error(`来源外部清理记录无效: ${key}`);
  }
  const candidate = parsed as Partial<AssetSourceExternalCleanup>;
  const account = candidate.longbridgeAccount;
  if (
    typeof candidate.id !== "string" ||
    typeof candidate.sourceId !== "string" ||
    (candidate.credentialReference !== null && typeof candidate.credentialReference !== "string") ||
    (account !== null &&
      (typeof account !== "object" ||
        account === null ||
        typeof account.memberId !== "string" ||
        typeof account.accountChannel !== "string"))
  ) {
    throw new Error(`来源外部清理记录无效: ${key}`);
  }
  return {
    id: candidate.id,
    sourceId: candidate.sourceId,
    credentialReference: candidate.credentialReference,
    longbridgeAccount: account,
  };
}

/** 来源连接、重连、断开与删除写入模块；事务边界由调用方持有。 */
export class SqliteAssetSourceConnectionStore {
  constructor(
    private readonly database: DatabaseSync,
    private readonly data: SqliteAssetSourceDataStore,
    private readonly readModel: SqliteDashboardReadModel,
    private readonly observations: SqliteObservationStore,
    private readonly cards: SqliteAssetCardStore,
    private readonly metadata: SqliteMetadataStore,
  ) {}

  connect(connected: { source: AssetSourceSummary; card: Card }, capturedAt: string, checked?: SourceConnection[]): void {
    if (connected.source.kind === "longbridge") {
      const connection = parseConnection(connected.source.credentialReference);
      if (connection) {
        if (connection.accountId !== connected.source.accountId) throw new Error("长桥来源账户编号不一致");
        const state = this.longbridgeConnectionState();
        verifyNewAccount(state.sources, connection.account, source => state.accounts[source.id] ?? null);
      }
    }
    const { kind, accountId } = connected.source;
    const sources = this.readModel.listSourceConnections();
    assertNewSource(sources, kind, accountId);
    if (isEvmWatchSourceKind(kind)) {
      assertCheckedBindings(sources.filter(source => source.kind === kind), checked);
    }
    const sourcePosition = (
      this.database.prepare("SELECT COUNT(*) AS count FROM asset_sources").get() as SqliteRow
    ).count as number;
    this.data.insert(connected.source, sourcePosition);
    this.cards.append(connected.card);
    this.observations.recordSource(connected.source.id, capturedAt);
  }

  reconnect(
    sourceId: string,
    sourceKind: SourceConnectionKind,
    result: SourceAuthorizationResult,
    credentialReference: string,
    checked?: SourceConnection[],
  ): void {
    const source = this.readModel.sourceById(sourceId);
    const kind = connectedSourceKind(sourceKind, result);
    if (!source || source.kind !== kind) {
      throw new Error("资产来源不存在或类型不匹配");
    }
    if (kind === "bit") assertCheckedBindings([source], checked);
    if (source.accountId !== result.account.id) {
      throw new Error("新授权对应的账户与原来源不一致");
    }
    const updated: AssetSourceSummary = {
      ...source,
      label: result.account.label,
      accountId: result.account.id,
      permissions: result.permissions,
      credentialReference,
      snapshot: result.snapshot,
      lifecycle: "connected",
      sync: {
        status: "current",
        lastSuccessfulAt: result.snapshot.syncedAt,
        lastAttemptAt: result.snapshot.syncedAt,
        error: null,
      },
    };
    this.data.update(walletRefresh(source, updated));
    if (source.credentialReference !== credentialReference) {
      this.queueCredentialCleanup(sourceId, source.credentialReference);
    }
  }

  queueReplacedCredentials(next: readonly AssetSourceSummary[]): void {
    const seen = new Set(next.map(source => source.credentialReference));
    const current = this.database.prepare(
      "SELECT id, credential_reference FROM asset_sources WHERE kind <> 'manual' AND credential_reference IS NOT NULL",
    ).all() as { id: string; credential_reference: string }[];
    for (const { id, credential_reference } of current) {
      if (seen.has(credential_reference)) continue;
      this.queueCredentialCleanup(id, credential_reference);
      seen.add(credential_reference);
    }
  }

  private queueCredentialCleanup(sourceId: string, credentialReference: string | null): void {
    if (credentialReference === null || isLongbridgeExternalReference(credentialReference)) return;
    this.recordExternalCleanup({ id: randomUUID(), sourceId, credentialReference, longbridgeAccount: null });
  }

  disconnect(sourceId: string): { manual: boolean; reference: string | null } {
    const source = this.database
      .prepare(
        "SELECT kind, credential_reference FROM asset_sources WHERE id = ?",
      )
      .get(sourceId) as SqliteRow | undefined;
    if (source === undefined) throw new Error("资产来源不存在");
    this.database
      .prepare("UPDATE asset_sources SET lifecycle = 'disconnected' WHERE id = ?")
      .run(sourceId);
    return {
      manual: source.kind === "manual",
      reference: typeof source.credential_reference === "string" ? source.credential_reference : null,
    };
  }

  restore(sourceId: string, credentialReference: string | null): void {
    const reference = this.longbridgeReference(sourceId);
    if (reference !== undefined) {
      this.boundAccount(sourceId, reference);
      this.longbridgeTransport(sourceId, reference);
      if (reference && isLongbridgeExternalReference(reference) && !parseConnection(reference)) {
        throw new Error("请使用原账户重新连接长桥 CLI");
      }
    }
    const result = this.database.prepare(`
      UPDATE asset_sources SET lifecycle = 'connected'
      WHERE id = ? AND lifecycle = 'disconnected'
        AND ((kind = 'manual' AND ? IS NULL) OR (kind <> 'manual' AND credential_reference = ?))
    `).run(sourceId, credentialReference, credentialReference);
    if (result.changes === 0) throw new Error("资产来源连接已改变，请刷新后重试");
  }

  private longbridgeReference(sourceId: string) {
    const source = this.database.prepare("SELECT credential_reference FROM asset_sources WHERE id = ? AND kind = 'longbridge'")
      .get(sourceId) as { credential_reference: string | null } | undefined;
    return source?.credential_reference;
  }

  longbridgeConnectionState(): LongbridgeConnectionState {
    const rows = this.database.prepare(`
      SELECT s.id, s.account_id, s.credential_reference, s.lifecycle,
        CASE WHEN s.lifecycle = 'disconnected' AND json_valid(p.coverage_json)
          THEN json_type(p.coverage_json, '$.historyOnly') = 'true' END AS history_only
      FROM asset_sources s LEFT JOIN asset_source_snapshots p ON p.source_id = s.id
      WHERE s.kind = 'longbridge' ORDER BY s.position
    `).all() as { id: string; account_id: string; credential_reference: string | null; lifecycle: "connected" | "disconnected" | null; history_only: number | null }[];
    const state: LongbridgeConnectionState = { sources: [], accounts: Object.create(null), transports: Object.create(null) };
    for (const { id, account_id: accountId, credential_reference: credentialReference, lifecycle, history_only } of rows) {
      const source = { id, kind: "longbridge" as const, accountId, credentialReference,
        ...(lifecycle && { lifecycle }), ...(history_only === 1 && { historyOnly: true }) };
      try {
        const account = this.boundAccount(id, credentialReference, accountId);
        const transport = this.longbridgeTransport(id, credentialReference);
        if (account) state.accounts[id] = account;
        if (transport) state.transports[id] = transport;
        state.sources.push(source);
      } catch {
        state.sources.push({ ...source, bindingInvalid: true });
      }
    }
    return state;
  }

  longbridgeTransport(sourceId: string, reference = this.longbridgeReference(sourceId)): LongbridgeTransportStatus | null {
    const value = this.metadata.get(`longbridge_transport:${sourceId}`);
    if (value === null) return null;
    const saved: unknown = JSON.parse(value);
    if (!isRecord(saved) || !isRecord(saved.status) || !isIsoInstant(saved.status.at)) throw new Error("长桥读取记录无效");
    return saved.reference === reference && saved.status.transport === "cli"
      ? { transport: "cli", at: saved.status.at } : null;
  }

  recordLongbridgeTransport(reference: string, status: LongbridgeTransportStatus): void {
    const source = this.database.prepare(`
      SELECT id FROM asset_sources
      WHERE kind = 'longbridge' AND credential_reference = ? AND lifecycle IS NOT 'disconnected'
      ORDER BY position LIMIT 1
    `).get(reference);
    if (!source) return;
    const id = source.id as string;
    this.boundAccount(id, reference);
    const previous = this.longbridgeTransport(id, reference);
    if (previous) {
      const elapsed = compareObservationTimes(status.at, previous.at);
      if (elapsed < 60_000) return;
    }
    this.metadata.set(`longbridge_transport:${id}`, JSON.stringify({ reference, status }));
  }

  verifyLongbridgeBinding(source: AssetSourceSummary): void {
    const connection = parseConnection(source.credentialReference);
    if (!connection || connection.accountId !== source.accountId) throw new Error("长桥来源绑定已改变");
    const account = this.boundAccount(source.id, source.credentialReference, source.accountId);
    if (!account) throw new Error("无法核对长桥账户身份");
    sameAccount(account, connection.account);
    this.longbridgeTransport(source.id, source.credentialReference);
  }

  longbridgeAccount(sourceId: string): LongbridgeAccountIdentity | null {
    const reference = this.longbridgeReference(sourceId);
    return reference === undefined ? null : this.boundAccount(sourceId, reference);
  }

  pinLongbridgeAccount(sourceId: string, account: LongbridgeAccountIdentity): void {
    const reference = this.longbridgeReference(sourceId);
    if (!reference) throw new Error("长桥来源不存在或未授权");
    if (!isLongbridgeAccountIdentity(account)) throw new Error("长桥账户身份无效");
    const existing = this.boundAccount(sourceId, reference);
    if (existing) sameAccount(existing, account);
    const { memberId, accountChannel } = account;
    this.metadata.set(`longbridge_account:${sourceId}`, JSON.stringify({ memberId, accountChannel }));
  }

  private boundAccount(sourceId: string, reference: string | null, accountId?: string): LongbridgeAccountIdentity | null {
    const stored = parseStoredConnection(reference);
    const daily = this.metadata.get(`longbridge_daily_assets:${sourceId}`);
    const pinned = this.metadata.get(`longbridge_account:${sourceId}`);
    const id = accountId ?? this.database.prepare("SELECT account_id FROM asset_sources WHERE id = ?").get(sourceId)?.account_id;
    if (stored && stored.accountId !== id) throw new Error("长桥来源账户编号不一致");
    let account = stored?.account ?? null;
    if (daily !== null) {
      const config: unknown = JSON.parse(daily);
      if (!isRecord(config) || !isLongbridgeAccountIdentity(config.account) ||
          (config.sourceId !== undefined && config.sourceId !== sourceId) ||
          (config.accountId !== undefined && config.accountId !== id)) throw new Error("长桥逐日资产身份无效");
      if (account) sameAccount(account, config.account);
      account = config.account;
    }
    if (pinned !== null) {
      const identity: unknown = JSON.parse(pinned);
      if (!isLongbridgeAccountIdentity(identity)) throw new Error("长桥历史身份无效");
      if (account) sameAccount(account, identity);
      account = identity;
    }
    return account;
  }

  delete(sourceId: string) {
    const source = this.database.prepare("SELECT kind, credential_reference FROM asset_sources WHERE id = ?")
      .get(sourceId) as { kind: string; credential_reference: string | null } | undefined;
    if (source === undefined) throw new Error("资产来源不存在");
    const reference = source.credential_reference;
    const credentialReference = reference !== null && !isLongbridgeExternalReference(reference) ? reference : null;
    const longbridgeAccount = source.kind === "longbridge" ? this.boundAccount(sourceId, reference) : null;
    const cleanup = credentialReference !== null || longbridgeAccount !== null
      ? { id: randomUUID(), sourceId, credentialReference, longbridgeAccount } : null;
    if (cleanup) this.recordExternalCleanup(cleanup);
    const baselineDays = this.database
      .prepare(
        "SELECT day FROM daily_asset_source_snapshots WHERE source_id = ?",
      )
      .all(sourceId) as SqliteRow[];
    const trendDays = this.database
      .prepare(
        "SELECT day FROM daily_asset_source_trend_observations WHERE source_id = ?",
      )
      .all(sourceId) as SqliteRow[];
    this.database
      .prepare(`
        DELETE FROM formal_daily_settlements
        WHERE anchor_key IN (
          SELECT anchor_key
          FROM formal_daily_settlement_sources
          WHERE source_id = ?
        )
      `)
      .run(sourceId);
    this.cards.deleteForSource(sourceId);
    this.database
      .prepare("DELETE FROM daily_asset_source_snapshots WHERE source_id = ?")
      .run(sourceId);
    this.database
      .prepare("DELETE FROM daily_asset_source_trend_observations WHERE source_id = ?")
      .run(sourceId);
    this.database
      .prepare("DELETE FROM imported_asset_source_history_observations WHERE source_id = ?")
      .run(sourceId);
    this.database.prepare("DELETE FROM asset_sources WHERE id = ?").run(sourceId);
    this.metadata.deleteMany([
      `longbridge_account:${sourceId}`,
      `longbridge_transport:${sourceId}`,
      `longbridge_daily_assets:${sourceId}`,
    ]);
    // 永久删除仍清除全部历史引用；断开和隐藏不会执行此路径。
    this.database.prepare(`UPDATE daily_asset_trend_observations
      SET source_scope_json = (SELECT json_group_array(value) FROM json_each(source_scope_json) WHERE value != ?)
      WHERE source_scope_json IS NOT NULL`).run(sourceId);
    this.database.prepare(`UPDATE daily_asset_trend_observations
      SET paused_manual_source_ids_json = NULLIF((
        SELECT json_group_array(value) FROM json_each(paused_manual_source_ids_json) WHERE value != ?
      ), '[]')
      WHERE EXISTS (SELECT 1 FROM json_each(paused_manual_source_ids_json) WHERE value = ?)`).run(sourceId, sourceId);
    compactPositions(this.database, "asset_sources");
    for (const { day } of baselineDays) {
      this.observations.recalculate(day as string, {
        snapshot: "daily_asset_snapshots",
        source: "daily_asset_source_snapshots",
      });
    }
    for (const { day } of trendDays) this.observations.recalculateTrend(day as string);
    return { reference, cleanup };
  }

  recordExternalCleanup(cleanup: AssetSourceExternalCleanup): void {
    this.metadata.set(
      `${EXTERNAL_CLEANUP_PREFIX}${cleanup.id}`,
      JSON.stringify(cleanup),
    );
  }

  detachLongbridgeArchive(cleanupId: string, account: LongbridgeAccountIdentity, detach: () => undefined): void {
    const key = EXTERNAL_CLEANUP_PREFIX + cleanupId;
    const value = this.metadata.get(key);
    if (value === null) return;
    const pending = parseExternalCleanup(value, key);
    if (!pending.longbridgeAccount) throw new Error("清理任务未关联长桥账户");
    sameAccount(pending.longbridgeAccount, account);
    const sources = this.database.prepare("SELECT id, credential_reference FROM asset_sources WHERE kind = 'longbridge'")
      .all() as { id: string; credential_reference: string | null }[];
    for (const source of sources) {
      const current = this.boundAccount(source.id, source.credential_reference);
      if (current?.memberId === account.memberId && current.accountChannel === account.accountChannel) return;
    }
    detach();
  }

  listPendingExternalCleanups(): AssetSourceExternalCleanup[] {
    return this.metadata
      .listByPrefix(EXTERNAL_CLEANUP_PREFIX)
      .map(({ key, value }) => parseExternalCleanup(value, key));
  }

  completeExternalCleanup(id: string): void {
    this.metadata.delete(`${EXTERNAL_CLEANUP_PREFIX}${id}`);
  }

}
