import { historicalRecordTotals } from "@/domain/valuation";
import type { SourceHistoryQuery } from "@/server/ports";
import type { DatabaseSync } from "node:sqlite";
import { dailyAssetSourceId, dailyAssetRecordId, type InvestmentBookState } from "@/domain/investment-books";
import { isRefreshableAssetSource } from "@/domain/asset-sources";
import { offsetDay } from "@/domain/calendar-day";
import { localSettlementDay, marketClose, SETTLEMENT_MARKET_DETAILS } from "@/domain/formal-settlement-schedule";
import { isCalendarDay } from "@/shared/guards";
import type { ImportedAssetSourceHistoryObservation } from "@/domain/asset-history";
import type { LongbridgeDailyAssetsConfig } from "@/server/asset-sources/longbridge-daily-assets";
import { parseConnection, sameAccount } from "@/server/asset-sources/longbridge-connection";
import { verifiedClose, type MarketCloseResult } from "../../../plugins/sdk/longbridge-market-close";
import type { SqliteDashboardComposition } from "./sqlite-database-composition";

const key = (sourceId: string) => `longbridge_daily_assets:${sourceId}`;
const leaseKey = "longbridge_daily_assets_lease";

function eligible(state: InvestmentBookState, config: LongbridgeDailyAssetsConfig) {
  const opening = state.records.find(r => r.bookId === "us-stocks" && r.kind === "opening" && !r.voidedAt);
  const voided = new Set(state.records.filter(r => r.voidedAt && r.id === dailyAssetRecordId(config.sourceId, r.day)).map(r => r.day));
  return (day: string) => day >= config.fromDay && (!opening || day >= opening.day) && !voided.has(day) &&
    dailyAssetSourceId(state.members, day) === config.sourceId;
}

/** 只读投影。禁用、退出或变更账本范围后，无需反写基准、趋势、导入记录或资金。 */
export function marketCloseHistory(database: DatabaseSync, query?: SourceHistoryQuery): ImportedAssetSourceHistoryObservation[] {
  const rows = database.prepare(`
    SELECT c.day, c.source_id, s.label, m.value, t.exchange_rates_json, c.checked_at,
      json_extract(c.revisions, '$[#-1].value') AS valuation
    FROM longbridge_market_closes c JOIN asset_sources s ON s.id=c.source_id
    LEFT JOIN daily_asset_trend_observations t ON t.day=c.day
    JOIN schema_metadata m ON m.key=? || c.source_id
    WHERE s.kind='longbridge' AND json_extract(m.value,'$.marketClose')=1
      AND json_extract(m.value,'$.accountId')=s.account_id
      ${query ? "AND c.source_id=?" : ""}
      ${query?.from ? "AND c.day>=?" : ""}
      ${query?.to ? "AND c.day<=?" : ""}
      AND (c.gap IS NULL OR c.gap NOT IN ('holiday','open') OR c.revisions!='[]')
    ORDER BY c.day`).all(key(""), ...(query ? [query.sourceId] : []),
      ...(query?.from ? [query.from] : []), ...(query?.to ? [query.to] : []));
  if (!rows.length) return [];
  const stored = database.prepare("SELECT payload_json FROM investment_book_state WHERE id=1").get();
  if (!stored) return [];
  const state = JSON.parse(stored.payload_json as string) as InvestmentBookState;
  const scopes = new Map<string, ReturnType<typeof eligible>>();
  const result: ImportedAssetSourceHistoryObservation[] = [];
  for (const row of rows) {
    const id = row.source_id as string, day = row.day as string;
    if (!scopes.has(id)) scopes.set(id, eligible(state, JSON.parse(row.value as string)));
    if (!scopes.get(id)!(day)) continue;
    const value = typeof row.valuation === "string" ? JSON.parse(row.valuation) : null;
    const CNY = value && row.exchange_rates_json
      ? historicalRecordTotals({ currency: "USD", amount: value.USD }, JSON.parse(row.exchange_rates_json as string)).CNY : null;
    result.push({ day, sourceId: id, label: row.label as string, kind: "longbridge",
      marketClose: value ? "official" : "pending", capturedAt: value?.closeAt ?? row.checked_at as string,
      complete: !!value, status: value ? "complete" : "incomplete",
      total: { USD: value?.USD ?? null, HKD: value?.HKD ?? null, CNY } });
  }
  return result;
}

export class SqliteLongbridgeDailyAssets {
  constructor(private readonly stores: SqliteDashboardComposition) {}

  enabled(id: string) {
    const value = this.stores.metadata.get(key(id));
    return !!value && JSON.parse(value).marketClose === true;
  }

  configure(id: string, fromDay: string, enabled: boolean) {
    const { readModel, metadata, investmentBooks } = this.stores;
    const source = readModel.sourceById(id);
    const previous = metadata.get(key(id));
    if (!enabled) {
      if (!previous || !JSON.parse(previous).marketClose) throw new Error("该账户未启用日结");
      this.revoke(id);
      metadata.set(key(id), JSON.stringify({ ...JSON.parse(previous), marketClose: false }));
      return;
    }
    const bound = parseConnection(source?.credentialReference ?? null);
    const state = investmentBooks.stored();
    if (!source || source.kind !== "longbridge" || !isRefreshableAssetSource(source) || !bound ||
        bound.accountId !== source.accountId || !isCalendarDay(fromDay) ||
        !state?.members.some(m => m.sourceId === id && m.confirmed && m.bookId === "us-stocks"))
      throw new Error("需核对长桥 CLI 账户、日期和美股账本归属");
    if (previous) {
      const existing = JSON.parse(previous);
      sameAccount(existing.account, bound.account);
      if (existing.accountId !== source.accountId || existing.fromDay !== fromDay) throw new Error("原长桥历史范围不同");
    }
    const config: LongbridgeDailyAssetsConfig = { sourceId: id, accountId: bound.accountId,
      credentialReference: source.credentialReference!, account: bound.account, fromDay, marketClose: true };
    metadata.set(key(id), JSON.stringify(config));
  }

  list(now: string) {
    const { readModel, database, metadata, investmentBooks } = this.stores;
    const configured = metadata.listByPrefix(key("")).flatMap(row => {
      const config = JSON.parse(row.value) as LongbridgeDailyAssetsConfig;
      return config.marketClose && key(config.sourceId) === row.key && isCalendarDay(config.fromDay) ? [config] : [];
    });
    if (!configured.length) return [];
    const state = investmentBooks.stored();
    if (!state) return [];
    const today = localSettlementDay(new Date(now), SETTLEMENT_MARKET_DETAILS.US.timeZone);
    // 13 点起先查询是否半日市。普通交易日由插件返回 open，等待实际收盘。
    const last = marketClose(today, "US", { tradingDays: [], halfTradingDays: [today] }).getTime() <= Date.parse(now)
      ? today : offsetDay(today, -1);
    return configured.flatMap(config => {
      const source = readModel.sourceById(config.sourceId);
      if (!source || source.kind !== "longbridge" || !isRefreshableAssetSource(source) ||
          source.accountId !== config.accountId || source.credentialReference !== config.credentialReference) return [];
      const bound = parseConnection(source.credentialReference);
      if (!bound || bound.accountId !== source.accountId || bound.account.memberId !== config.account.memberId ||
          bound.account.accountChannel !== config.account.accountChannel) return [];
      const inScope = eligible(state, config);
      const checked = new Map(database.prepare("SELECT day,next_check FROM longbridge_market_closes WHERE source_id=?")
        .all(source.id).map(r => [r.day as string, r.next_check as string]));
      const due: string[] = [];
      for (let day = last; day >= config.fromDay; day = offsetDay(day, -1)) {
        if ((checked.get(day) ?? "") <= now && inScope(day)) due.push(day);
      }
      if (!due.length) return [];
      // 新交易日优先，旧缺口和已入账更正按到期时间轮询，避免同一张迟到结单堵住历史回补。
      const weekStart = offsetDay(last, -6);
      const target = due.find(d => d >= weekStart) ??
        due.toSorted((a, b) => (checked.get(a) ?? "").localeCompare(checked.get(b) ?? ""))[0];
      const start = offsetDay(target, -6);
      const days = due.filter(d => d <= target && d >= start);
      return [{ source, config, days }];
    });
  }

  claim(token: string, now: string) { return this.stores.refreshState.claimLease(leaseKey, token, now, 60_000); }
  private owns(token: string, now: string) { return this.stores.refreshState.ownsLease(leaseKey, token, now); }
  resetAfterRestore() {
    this.revoke();
    // 业务备份没有本机授权和结单，恢复后须重新核对账户范围。
    for (const row of this.stores.metadata.listByPrefix(key(""))) {
      const config = JSON.parse(row.value) as LongbridgeDailyAssetsConfig;
      if (config.marketClose) this.stores.metadata.set(row.key, JSON.stringify({ ...config, marketClose: false }));
    }
  }
  revoke(sourceId?: string) {
    if (sourceId === undefined || this.stores.metadata.get(key(sourceId)) !== null) this.stores.refreshState.revokeLease(leaseKey);
  }
  release(token: string) { this.stores.refreshState.releaseLease(leaseKey, token); }

  save(config: LongbridgeDailyAssetsConfig, rows: MarketCloseResult[], now: string, token: string) {
    const { database, readModel, investmentBooks, metadata } = this.stores;
    const source = readModel.sourceById(config.sourceId);
    const state = investmentBooks.stored();
    if (!this.owns(token, now) || !state || !source || source.kind !== "longbridge" || !isRefreshableAssetSource(source) ||
        !config.marketClose || metadata.get(key(source.id)) !== JSON.stringify(config) ||
        source.accountId !== config.accountId || source.credentialReference !== config.credentialReference)
      throw new Error("长桥日结租约、账户或配置已改变");
    const inScope = eligible(state, config);
    if (new Set(rows.map(r => r.day)).size !== rows.length) throw new Error("日结日期重复");
    const previous = database.prepare("SELECT revisions FROM longbridge_market_closes WHERE source_id=? AND day=?");
    const write = database.prepare(`INSERT INTO longbridge_market_closes(source_id,day,checked_at,next_check,gap,revisions)
      VALUES (?,?,?,?,?,?) ON CONFLICT(source_id,day) DO UPDATE SET checked_at=excluded.checked_at,
      next_check=excluded.next_check,gap=excluded.gap,revisions=excluded.revisions`);
    for (const row of rows) {
      if (!isCalendarDay(row.day) || !inScope(row.day)) throw new Error("交易日不在账本范围");
      if (row.evidence && (row.gap || row.session === "holiday")) throw new Error("结单与交易状态冲突");
      const holiday = row.session === "holiday";
      const open = row.gap === "open";
      const value = holiday || open || row.gap === "unavailable" ? null : verifiedClose(row, now);
      const prior = previous.get(source.id, row.day);
      const revisions = prior ? JSON.parse(prior.revisions as string) : [];
      const last = revisions.at(-1);
      if (value && (!last || last.evidence.digest !== row.evidence?.digest || last.value.closeAt !== value.closeAt)) {
        revisions.push({ fetchedAt: now, evidence: row.evidence, value });
      }
      const recent = Date.parse(now) - Date.parse(row.day) < 7 * 86_400_000;
      const minutes = row.gap === "unavailable" ? 5 : holiday ? 30 * 1440 :
        recent ? (value ? 360 : 15) : value ? 30 * 1440 : 7 * 1440;
      const next = open ? marketClose(row.day, "US", { tradingDays: [row.day], halfTradingDays: [] })
        : new Date(Date.parse(now) + minutes * 60_000);
      write.run(source.id, row.day, now, next.toISOString(),
        holiday ? "holiday" : row.gap ?? null, JSON.stringify(revisions));
    }
  }
}
