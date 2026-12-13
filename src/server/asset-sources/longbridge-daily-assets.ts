import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { rm } from "node:fs/promises";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { shanghaiDay } from "@/domain/daily-asset-snapshots";
import { parseSourceInvestmentRecordAmount } from "@/domain/source-investment-records";
import type { AssetSourceSummary, Clock } from "@/server/ports";
import { type LongbridgeAccountIdentity } from "./longbridge-keychain-sdk";
import { isLongbridgeAccountIdentity } from "./longbridge-connection";

import { LONG_BRIDGE_DAILY_PATH, dailyAssetQuery, isDailyAssetDay } from "../../../plugins/sdk/longbridge-daily-query";
export { LONG_BRIDGE_DAILY_PATH, dailyAssetQuery } from "../../../plugins/sdk/longbridge-daily-query";

export interface LongbridgeDailyAssetsConfig {
  sourceId: string;
  accountId: string | null;
  credentialReference: string;
  account: LongbridgeAccountIdentity;
  fromDay: string;
  nextAttemptAt?: string;
  lastSuccessDay?: string;
  error?: "daily-assets-unavailable" | null;
}
export interface LongbridgeDailyAsset {
  day: string;
  sourceId: string;
  account: LongbridgeAccountIdentity;
  timeZone: "Asia/Shanghai";
  path: typeof LONG_BRIDGE_DAILY_PATH;
  query: { start: string; end: string };
  fetchedAt: string;
  response: unknown;
}
export interface LongbridgeDailyAssetsStore {
  detachLongbridgeArchive(cleanupId: string, account: LongbridgeAccountIdentity, detach: () => undefined): void;
  listLongbridgeDailyAssets(now: string): Promise<Array<{ config: LongbridgeDailyAssetsConfig; source: AssetSourceSummary; days: string[] }>>;
  claimLongbridgeDailyAssets(token: string, now: string): Promise<boolean>;
  ownsLongbridgeDailyAssets(token: string, now: string): Promise<boolean>;
  releaseLongbridgeDailyAssets(token: string): Promise<void>;
  saveLongbridgeDailyAssets(
    config: LongbridgeDailyAssetsConfig, rows: LongbridgeDailyAsset[], now: string, token?: string,
    publishArchive?: () => undefined,
  ): Promise<unknown>;
}

function archiveDirectory(dataDir: string, account: LongbridgeAccountIdentity): string {
  if (!isLongbridgeAccountIdentity(account)) throw new Error("长桥账户身份无效");
  return path.join(dataDir, "provider-history", "longbridge", `${account.accountChannel}-${account.memberId}`);
}


/** 不导入 invest_amount 或收益字段，也不从美元金额反推历史汇率。 */
export function dailyAssetAmount(row: LongbridgeDailyAsset, now: string): string {
  const query = dailyAssetQuery(row.day);
  const data = row.response as Record<string, unknown> | null;
  if (typeof row.fetchedAt !== "string" || !(Date.parse(row.fetchedAt) <= Date.parse(now))) {
    throw new Error("长桥每日资产采集时间无效");
  }
  const fetchedDay = shanghaiDay(row.fetchedAt);
  if (row.day >= fetchedDay || row.timeZone !== "Asia/Shanghai" || row.path !== LONG_BRIDGE_DAILY_PATH ||
      row.query.start !== query.start || row.query.end !== query.end ||
      !data || data.currency !== "USD" || data.end_date !== row.day || data.end_time !== query.end ||
      !isDailyAssetDay(data.trade_update_date) || data.trade_update_date < row.day || data.trade_update_date > fetchedDay) {
    throw new Error("长桥每日资产尚未更新或响应不匹配");
  }
  return parseSourceInvestmentRecordAmount(data.ending_asset_value, "valuation");
}

/** 在来源写事务内同步发布，避免删除来源后被在途响应重新创建归档。 */
export function archiveDailyAsset(dataDir: string, row: LongbridgeDailyAsset): undefined {
  dailyAssetQuery(row.day);
  const directory = archiveDirectory(dataDir, row.account);
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  const file = path.join(directory, `${row.day}.json`);
  const pending = `${file}.${randomUUID()}.tmp`;
  try {
    writeFileSync(pending, JSON.stringify(row, null, 2) + "\n", { mode: 0o600, flag: "wx" });
    renameSync(pending, file);
  } catch (error) {
    rmSync(pending, { force: true });
    throw error;
  }
}

export async function removeArchivedDailyAssets(
  store: Pick<LongbridgeDailyAssetsStore, "detachLongbridgeArchive">, dataDir: string,
  account: LongbridgeAccountIdentity, cleanupId: string,
): Promise<void> {
  if (!/^[\w-]+$/.test(cleanupId)) throw new Error("长桥归档清理标识无效");
  const directory = archiveDirectory(dataDir, account);
  const pending = `${directory}.deleting-${cleanupId}`;
  store.detachLongbridgeArchive(cleanupId, account, () => {
    if (existsSync(pending)) return;
    try { renameSync(directory, pending); }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    }
  });
  await rm(pending, { recursive: true, force: true });
}

/** 仅处理显式启用的来源；共用网页刷新和后台入口，每轮最多补七个已结束自然日。 */
export class LongbridgeDailyAssets {
  private running: Promise<void> | null = null;
  constructor(private readonly store: LongbridgeDailyAssetsStore, private readonly dataDir: string, private readonly clock: Clock,
    private readonly readDailyAsset: (source: AssetSourceSummary, account: LongbridgeAccountIdentity, day: string, signal: AbortSignal) => Promise<unknown>) {}

  removeArchive(account: LongbridgeAccountIdentity, cleanupId: string): Promise<void> {
    return removeArchivedDailyAssets(this.store, this.dataDir, account, cleanupId);
  }

  run(): Promise<void> {
    if (this.running) return this.running;
    this.running = this.collect().catch(() => {
      console.warn("长桥每日资产补取暂不可用，实时资产刷新结果保持有效。");
    }).finally(() => { this.running = null; });
    return this.running;
  }

  private async collect(): Promise<void> {
    const plans = await this.store.listLongbridgeDailyAssets(this.clock.now().toISOString());
    const due = ({ days, config }: typeof plans[number]) =>
      days.length > 0 && (!config.nextAttemptAt || config.nextAttemptAt <= this.clock.now().toISOString());
    if (!plans.some(due)) return;
    const token = randomUUID();
    if (!await this.store.claimLongbridgeDailyAssets(token, this.clock.now().toISOString())) return;
    const ownsLease = () => this.store.ownsLongbridgeDailyAssets(token, this.clock.now().toISOString());
    const signal = AbortSignal.timeout(45_000);
    let remaining = 7;
    try {
      for (const plan of await this.store.listLongbridgeDailyAssets(this.clock.now().toISOString())) {
        if (signal.aborted || remaining === 0) break;
        if (!due(plan)) continue;
        const { config, source, days } = plan;
        for (const day of days.slice(0, remaining)) {
          if (!await ownsLease() || signal.aborted) return;
          remaining--;
          try {
            const query = dailyAssetQuery(day);
            const response = await this.readDailyAsset(source, config.account, day, signal);
            const row: LongbridgeDailyAsset = { day, sourceId: source.id, account: config.account,
              timeZone: "Asia/Shanghai", path: LONG_BRIDGE_DAILY_PATH, query, fetchedAt: this.clock.now().toISOString(), response };
            dailyAssetAmount(row, this.clock.now().toISOString());
            signal.throwIfAborted();
            await this.store.saveLongbridgeDailyAssets(
              { ...config, error: null, lastSuccessDay: day, nextAttemptAt: undefined },
              [row], this.clock.now().toISOString(), token, () => archiveDailyAsset(this.dataDir, row),
            );
          } catch {
            if (!await ownsLease()) return;
            await this.store.saveLongbridgeDailyAssets({ ...config, error: "daily-assets-unavailable", nextAttemptAt: new Date(this.clock.now().getTime() + 5 * 60_000).toISOString() }, [], this.clock.now().toISOString(), token);
            console.warn("长桥每日资产补取失败，保留已取得数据，稍后重试。");
            break;
          } finally {
            try { await delay(1000, undefined, { signal }); }
            catch (error) { if (!signal.aborted) throw error; }
          }
        }
      }
    } finally {
      await this.store.releaseLongbridgeDailyAssets(token);
    }
  }
}
