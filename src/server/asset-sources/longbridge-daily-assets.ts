import { randomUUID } from "node:crypto";
import { existsSync, renameSync } from "node:fs";
import { rm } from "node:fs/promises";
import path from "node:path";
import type { MarketCloseResult } from "../../../plugins/sdk/longbridge-market-close";
import type { AssetSourceSummary, Clock } from "@/server/ports";
import { type LongbridgeAccountIdentity } from "./longbridge-keychain-sdk";
import { isLongbridgeAccountIdentity } from "./longbridge-connection";

export interface LongbridgeDailyAssetsConfig {
  sourceId: string;
  accountId: string | null;
  credentialReference: string;
  account: LongbridgeAccountIdentity;
  fromDay: string;
  marketClose: boolean;
}
export interface LongbridgeDailyAssetsStore {
  detachLongbridgeArchive(cleanupId: string, account: LongbridgeAccountIdentity, detach: () => undefined): void;
  listLongbridgeDailyAssets(now: string): Promise<Array<{ config: LongbridgeDailyAssetsConfig; source: AssetSourceSummary; days: string[] }>>;
  claimLongbridgeDailyAssets(token: string, now: string): Promise<boolean>;
  releaseLongbridgeDailyAssets(token: string): Promise<void>;
  saveLongbridgeDailyAssets(
    config: LongbridgeDailyAssetsConfig, rows: MarketCloseResult[], now: string, token: string,
  ): Promise<unknown>;
}

function archiveDirectory(dataDir: string, account: LongbridgeAccountIdentity): string {
  if (!isLongbridgeAccountIdentity(account)) throw new Error("长桥账户身份无效");
  return path.join(dataDir, "provider-history", "longbridge", `${account.accountChannel}-${account.memberId}`);
}

/** 清理旧版本留存的外部归档。新日结随 SQLite 来源级联删除。 */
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

/** 仅处理显式启用的来源；共用网页刷新和后台入口，每轮最多补七日。 */
export class LongbridgeDailyAssets {
  private running: Promise<void> | null = null;
  constructor(private readonly store: LongbridgeDailyAssetsStore, private readonly dataDir: string, private readonly clock: Clock,
    private readonly readDailyAsset: (source: AssetSourceSummary, account: LongbridgeAccountIdentity, days: string[], signal: AbortSignal) => Promise<MarketCloseResult[]>) {}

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
    const now = () => this.clock.now().toISOString();
    if (!(await this.store.listLongbridgeDailyAssets(now())).length) return;
    const token = randomUUID();
    if (!await this.store.claimLongbridgeDailyAssets(token, now())) return;
    try {
      const [plan] = await this.store.listLongbridgeDailyAssets(now());
      if (!plan) return;
      const { config, source, days } = plan;
      const signal = AbortSignal.timeout(45_000);
      let rows: MarketCloseResult[];
      try {
        rows = await this.readDailyAsset(source, config.account, days, signal);
        signal.throwIfAborted();
        if (rows.length !== days.length || new Set(rows.map(row => row.day)).size !== days.length ||
            rows.some(row => !days.includes(row.day))) throw new Error("结单日期与计划不符");
      } catch {
        // 无日历时不推测是否开市，也不覆盖已有日结。
        rows = days.map(day => ({ day, session: "regular", gap: "unavailable" }));
        console.warn("长桥日结读取失败，保留已取得数据，稍后重试。");
      }
      await this.store.saveLongbridgeDailyAssets(config, rows, now(), token);
    } finally {
      await this.store.releaseLongbridgeDailyAssets(token);
    }
  }
}
