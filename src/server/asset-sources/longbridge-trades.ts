import {
  validateLongbridgeTrades,
  type LongbridgeTrade,
  type LongbridgeTradeDayFilter,
  type LongbridgeTradeDaySummary,
  type LongbridgeTradeListFilter,
  type LongbridgeTradeSync,
} from "@/domain/longbridge-trades";
import { isRefreshableAssetSource } from "@/domain/asset-sources";
import type {
  AssetSourceSummary,
  Clock,
  LongbridgeTradeDaysResult,
  LongbridgeTradeHistory,
  LongbridgeTradeListResult,
  LongbridgeTradeReader,
} from "@/server/ports";

export interface LongbridgeTradeCacheState extends LongbridgeTradeSync {
  credentialReference: string;
}

export interface LongbridgeTradeCacheStore {
  readState(sourceId: string): Promise<LongbridgeTradeCacheState | null>;
  queryDays(sourceId: string, filter: LongbridgeTradeDayFilter): Promise<LongbridgeTradeDaySummary[]>;
  queryTrades(sourceId: string, filter: LongbridgeTradeListFilter): Promise<{ trades: LongbridgeTrade[]; total: number }>;
  replace(
    sourceId: string,
    credentialReference: string,
    trades: LongbridgeTrade[],
    attemptedAt: string,
  ): Promise<void>;
  recordFailure(sourceId: string, credentialReference: string, attemptedAt: string): Promise<void>;
}

export class LongbridgeTradeUnavailableError extends Error {
  constructor() {
    super("长桥历史成交暂时无法读取");
    this.name = "LongbridgeTradeUnavailableError";
  }
}

const FRESH_FOR_MS = 5 * 60_000;
const RETRY_AFTER_FAILURE_MS = 20_000;

/** 只缓存长桥返回的成交事实；刷新失败保留上次成功结果，不回写任何账务数据。 */
export class LongbridgeTrades implements LongbridgeTradeHistory {
  private readonly refreshing = new Map<string, Promise<void>>();

  constructor(
    private readonly store: LongbridgeTradeCacheStore,
    private readonly reader: LongbridgeTradeReader,
    private readonly clock: Clock,
  ) {}

  async days(source: AssetSourceSummary, filter: LongbridgeTradeDayFilter): Promise<LongbridgeTradeDaysResult> {
    const state = await this.ensureFresh(source, filter.refresh === true);
    if (!state.lastSuccessfulAt) throw new LongbridgeTradeUnavailableError();
    return { days: await this.store.queryDays(source.id, filter), sync: this.sync(state) };
  }

  async list(source: AssetSourceSummary, filter: LongbridgeTradeListFilter): Promise<LongbridgeTradeListResult> {
    const state = await this.ensureFresh(source, filter.refresh === true);
    if (!state.lastSuccessfulAt) throw new LongbridgeTradeUnavailableError();
    const page = await this.store.queryTrades(source.id, filter);
    return { ...page, sync: this.sync(state) };
  }

  private sync(state: LongbridgeTradeCacheState): LongbridgeTradeSync {
    return {
      lastSuccessfulAt: state.lastSuccessfulAt,
      lastAttemptAt: state.lastAttemptAt,
      refreshFailed: state.refreshFailed,
    };
  }

  private async ensureFresh(source: AssetSourceSummary, force: boolean): Promise<LongbridgeTradeCacheState> {
    if (source.kind !== "longbridge" || !source.credentialReference || !isRefreshableAssetSource(source)) {
      throw new LongbridgeTradeUnavailableError();
    }
    const credentialReference = source.credentialReference;
    let state = await this.store.readState(source.id);
    if (state && state.credentialReference !== credentialReference) state = null;
    const now = this.clock.now().getTime();
    const lastSuccess = state?.lastSuccessfulAt ? Date.parse(state.lastSuccessfulAt) : NaN;
    const lastAttempt = state?.lastAttemptAt ? Date.parse(state.lastAttemptAt) : NaN;
    const fresh = Number.isFinite(lastSuccess) && now - lastSuccess < FRESH_FOR_MS;
    const coolingDown = state?.refreshFailed && Number.isFinite(lastAttempt) &&
      now - lastAttempt < RETRY_AFTER_FAILURE_MS;
    if (!force && (fresh || coolingDown)) return state!;
    await this.refresh(source, credentialReference);
    state = await this.store.readState(source.id);
    if (state && state.credentialReference !== credentialReference) state = null;
    return state ?? {
      credentialReference,
      lastSuccessfulAt: null,
      lastAttemptAt: new Date(now).toISOString(),
      refreshFailed: true,
    };
  }

  private async refresh(source: AssetSourceSummary, credentialReference: string): Promise<void> {
    const key = `${source.id}\0${credentialReference}`;
    const current = this.refreshing.get(key);
    if (current) return current;
    const attemptedAt = this.clock.now().toISOString();
    let job: Promise<void>;
    job = (async () => {
      try {
        const trades = validateLongbridgeTrades(await this.reader.readTrades({ source }));
        await this.store.replace(source.id, credentialReference, trades, attemptedAt);
      } catch {
        await this.store.recordFailure(source.id, credentialReference, attemptedAt);
      }
    })().finally(() => {
      if (this.refreshing.get(key) === job) this.refreshing.delete(key);
    });
    this.refreshing.set(key, job);
    await job;
  }
}
