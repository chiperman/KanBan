import { dailyAssetRecordId, dailyAssetSourceId } from "@/domain/investment-books";
import { shanghaiDay } from "@/domain/daily-asset-snapshots";
import { isRefreshableAssetSource } from "@/domain/asset-sources";
import { dailyAssetAmount, dailyAssetQuery, type LongbridgeDailyAsset, type LongbridgeDailyAssetsConfig } from "@/server/asset-sources/longbridge-daily-assets";
import { sameAccount } from "@/server/asset-sources/longbridge-connection";
import type { SqliteDashboardComposition } from "./sqlite-database-composition";

const key = (sourceId: string) => `longbridge_daily_assets:${sourceId}`;
const leaseKey = "longbridge_daily_assets_lease";

/** 调用方持有共享 SQLite 事务；只替换资产，资金事实和其他来源不变。 */
export class SqliteLongbridgeDailyAssets {
  constructor(private readonly stores: SqliteDashboardComposition) {}

  list(now: string) {
    const { readModel, database } = this.stores;
    const configured = database.prepare(`
      SELECT source.id, settings.value FROM asset_sources AS source
      JOIN schema_metadata AS settings ON settings.key = ? || source.id
      WHERE source.kind = 'longbridge' AND source.lifecycle IS NOT 'disconnected'
        AND source.credential_reference IS NOT NULL
      ORDER BY source.position
    `).all(key("")) as Array<{ id: string; value: string }>;
    if (!configured.length) return [];
    const state = this.stores.investmentBooks.stored();
    const today = shanghaiDay(now);
    return configured.flatMap(({ id, value }) => {
      const source = readModel.sourceById(id);
      if (!source || !isRefreshableAssetSource(source) || !value) return [];
      const config = JSON.parse(value) as LongbridgeDailyAssetsConfig;
      if (source.id !== config.sourceId || source.accountId !== config.accountId || source.credentialReference !== config.credentialReference) return [];
      dailyAssetQuery(config.fromDay);
      const providerRecords = new Map(state?.records.filter(row => row.bookId === "us-stocks" && row.origin === "provider" &&
        row.kind === "valuation" && row.id === dailyAssetRecordId(source.id, row.day)).map(row => [row.day, row]));
      const imported = new Map((database.prepare("SELECT day, total_usd FROM imported_asset_source_history_observations WHERE source_id = ?").all(source.id) as Array<{ day: string; total_usd: string | null }>).map(row => [row.day, row.total_usd]));
      const days: string[] = [];
      for (let time = Date.parse(config.fromDay); time < Date.parse(today); time += 86_400_000) {
        const day = new Date(time).toISOString().slice(0, 10);
        if (state && dailyAssetSourceId(state.members, day) !== source.id) continue;
        const record = providerRecords.get(day);
        // 更正或作废保留的原件仍证明已补取，不能因此重新导入并复活旧金额。
        if (imported.get(day) == null || (!record || (!record.voidedAt && imported.get(day) !== record.amount))) days.push(day);
      }
      return [{ config, source, days }];
    });
  }

  claim(token: string, now: string) { return this.stores.refreshState.claimLease(leaseKey, token, now, 60_000); }
  owns(token: string, now: string) { return this.stores.refreshState.ownsLease(leaseKey, token, now); }
  revoke(sourceId?: string) {
    if (sourceId === undefined || this.stores.metadata.get(key(sourceId)) !== null) this.stores.refreshState.revokeLease(leaseKey);
  }
  release(token: string) { this.stores.refreshState.releaseLease(leaseKey, token); }

  save(config: LongbridgeDailyAssetsConfig, rows: LongbridgeDailyAsset[], now: string, token?: string) {
    const { database, readModel, investmentBooks, metadata, observations } = this.stores;
    if (token && !this.owns(token, now)) throw new Error("长桥历史补取租约已失效");
    const source = readModel.sourceById(config.sourceId);
    if (!source || source.kind !== "longbridge" || source.lifecycle === "disconnected" ||
        source.accountId !== config.accountId || source.credentialReference !== config.credentialReference) throw new Error("长桥历史目标来源已改变");
    dailyAssetQuery(config.fromDay);
    const previous = metadata.get(key(config.sourceId));
    if (previous) {
      const existing = JSON.parse(previous) as LongbridgeDailyAssetsConfig;
      sameAccount(existing.account, config.account);
      if (existing.fromDay !== config.fromDay || existing.credentialReference !== config.credentialReference || existing.accountId !== config.accountId) throw new Error("长桥历史配置已改变");
    }
    const state = investmentBooks.read();
    const amounts = new Map<string, string>();
    for (const row of rows) {
      if (amounts.has(row.day)) throw new Error("长桥每日资产日期重复");
      sameAccount(config.account, row.account);
      amounts.set(row.day, dailyAssetAmount(row, now));
      if (row.sourceId !== source.id || row.day < config.fromDay ||
          dailyAssetSourceId(state.members, row.day) !== source.id) throw new Error("长桥每日资产与账本来源范围不匹配");
    }
    const previousCount = state.records.length;
    const voided = new Set<string>();
    state.records = state.records.filter(row => {
      if (row.origin !== "provider" || !amounts.has(row.day) || row.id !== dailyAssetRecordId(source.id, row.day)) return true;
      if (row.voidedAt) voided.add(row.day);
      return !!row.voidedAt;
    });
    const removed = previousCount - state.records.length;
    for (const row of rows) {
      const amount = amounts.get(row.day)!;
      const id = dailyAssetRecordId(source.id, row.day);
      if (!voided.has(row.day)) {
        state.records.push({ id, originKey: id, bookId: "us-stocks", kind: "valuation", day: row.day, amount,
          currency: "USD", origin: "provider", recordedAt: row.fetchedAt, note: "长桥每日资产 · 上海自然日 · ending_asset_value" });
      }
      const capturedAt = new Date(Number(row.query.end) * 1000).toISOString();
      database.prepare("DELETE FROM source_investment_records WHERE source_id = ? AND day = ? AND kind = 'valuation'").run(source.id, row.day);
      database.prepare(`INSERT INTO imported_asset_source_history_observations
        (source_id, day, label, kind, captured_at, complete, status, total_usd, total_cny, total_hkd)
        VALUES (?, ?, ?, 'longbridge', ?, 1, 'complete', ?, NULL, NULL)
        ON CONFLICT(source_id, day) DO UPDATE SET label=excluded.label, kind=excluded.kind,
          captured_at=excluded.captured_at, complete=1, status='complete', total_usd=excluded.total_usd, total_cny=NULL, total_hkd=NULL`)
        .run(source.id, row.day, source.label, capturedAt, amount);
      // 仅校正已有组合观测中的长桥分量，不为缺少其他来源的历史创建组合日记录。
      for (const tables of [
        { source: "daily_asset_source_snapshots", snapshot: "daily_asset_snapshots" },
        { source: "daily_asset_source_trend_observations", snapshot: "daily_asset_trend_observations" },
      ] as const) {
        const updated = database.prepare(`UPDATE ${tables.source} SET captured_at=?, total_usd=?, total_cny=NULL,
          total_hkd=NULL, complete=0, status='incomplete', asset_class_totals_json=NULL WHERE source_id=? AND day=?`)
          .run(capturedAt, amount, source.id, row.day);
        if (updated.changes) observations.recalculate(row.day, tables);
      }
    }
    if (rows.length) investmentBooks.write(state);
    metadata.set(key(source.id), JSON.stringify({ ...config,
      lastSuccessDay: [previous ? (JSON.parse(previous) as LongbridgeDailyAssetsConfig).lastSuccessDay ?? "" : "", ...rows.map(row => row.day)].sort().at(-1) || undefined }));
    return { days: rows.length, removedValuations: removed };
  }
}
