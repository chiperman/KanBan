import { randomUUID } from "node:crypto";
import { compareObservationTimes } from "@/domain/asset-history";
import { isRefreshableAssetSource } from "@/domain/asset-sources";
import { shanghaiDay } from "@/domain/daily-asset-snapshots";
import { fullRefreshLeaseMs } from "@/server/refresh/asset-refresh-state";
import type { LongbridgeSdkRenewal } from "@/server/asset-sources/longbridge-keychain-sdk";
import type { AssetFullRefreshState, AssetRefreshReport, AssetSourceSummary, AssetSourceSyncState, AssetSources, AssetSynchronization, Clock, DailyAssetSnapshots, FormalDailySettlementRunner } from "@/server/ports";

export const COLLECTION_INTERVAL_MS = 60 * 60_000;
const RETRY_OFFSETS = [5 * 60_000, 15 * 60_000];
const SDK_CHECK_INTERVAL_MS = 24 * 60 * 60_000;

function sourceNeedsRetry(source: AssetSourceSummary, attemptedAt: string): boolean {
  return isRefreshableAssetSource(source) &&
    (source.sync.status === "expired" || compareObservationTimes(source.sync.lastAttemptAt, attemptedAt) < 0);
}

interface SdkAuthorizationState {
  checkedAt: string;
  expiresAt: number | null;
  attempts: number;
  nextRetryAt: string | null;
  error: string | null;
  retryable: boolean;
}

export interface CollectionState {
  checkedAt: string;
  completedAt: string | null;
  report: AssetRefreshReport | null;
  reportAt: string | null;
  lastFullSuccessAt: string | null;
  error: "collection-failed" | null;
  cycleAt: string | null;
  retryRound: number;
  retryPrepared: boolean;
  retrySourceIds: string[];
  nextRetryAt: string | null;
  formalCheckedAt: string | null;
  sdkAuthorization?: SdkAuthorizationState;
}

export function initialCollectionState(checkedAt: string, previous?: CollectionState): CollectionState {
  return {
    checkedAt, completedAt: previous?.completedAt ?? null, formalCheckedAt: previous?.formalCheckedAt ?? null,
    sdkAuthorization: previous?.sdkAuthorization, report: null, reportAt: null, lastFullSuccessAt: null, error: null,
    cycleAt: null, retryRound: 0, retryPrepared: false, retrySourceIds: [], nextRetryAt: null,
  };
}

export interface BackgroundCollectionStore {
  readCollectionState(): Promise<CollectionState | null>;
  saveCollectionState(state: CollectionState, token: string, now: string): Promise<boolean>;
  claimCollection(token: string, now: string): Promise<boolean>;
  releaseCollection(token: string): Promise<void>;
}

export interface CollectionStatus {
  state: CollectionState | null;
  health: "running" | "stopped" | "unknown";
  nextCollectionAt: string | null;
  day: string;
  firstCompleteAt: string | null;
  sources: {
    id: string;
    kind: AssetSourceSummary["kind"];
    label: string;
    observedAt: string | null;
    sync: Pick<AssetSourceSyncState, "status" | "lastSuccessfulAt" | "error" | "diagnostic">;
  }[];
}

/** 独立于网页会话的定时入口。 */
export class BackgroundAssetCollection {
  constructor(
    private readonly store: BackgroundCollectionStore,
    private readonly sources: AssetSources,
    private readonly observations: DailyAssetSnapshots,
    private readonly refreshState: AssetFullRefreshState,
    private readonly synchronization: AssetSynchronization,
    private readonly settlement: FormalDailySettlementRunner,
    private readonly clock: Clock,
    private readonly dailyAssetHistory?: { run(): Promise<void> },
    private readonly sdkAuthorization?: {
      sdkAuthorizationExpiry(): Promise<number | null>;
      renewSdkAuthorization(): Promise<LongbridgeSdkRenewal>;
    },
  ) {}

  private async maintainSdkAuthorization(state: CollectionState, now: string, save: () => Promise<boolean>): Promise<boolean> {
    if (!this.sdkAuthorization) return true;
    const previous = state.sdkAuthorization;
    const dailyDue = !previous || Date.parse(now) - Date.parse(previous.checkedAt) >= SDK_CHECK_INTERVAL_MS;
    if (!dailyDue && (!previous.nextRetryAt || previous.nextRetryAt > now)) return true;
    const current: SdkAuthorizationState = {
      checkedAt: dailyDue ? now : previous.checkedAt,
      expiresAt: previous?.expiresAt ?? null,
      attempts: (dailyDue ? 0 : previous.attempts) + 1,
      nextRetryAt: null, error: null, retryable: true,
    };
    current.nextRetryAt = current.attempts <= RETRY_OFFSETS.length
      ? new Date(Date.parse(current.checkedAt) + RETRY_OFFSETS[current.attempts - 1]).toISOString() : null;
    state.sdkAuthorization = current;
    // 网络调用前保存次数及补试计划，进程退出后也不会无限重试。
    if (!await save()) return false;
    try {
      current.expiresAt = await this.sdkAuthorization.sdkAuthorizationExpiry();
      if (current.expiresAt !== null && current.expiresAt * 1000 - Date.parse(now) <= SDK_CHECK_INTERVAL_MS) {
        if (previous?.error && !previous.retryable && previous.expiresAt === current.expiresAt) {
          // 已被明确拒绝的旧凭证只作本地检查；重新授权后到期时间改变才恢复续期。
          current.error = previous.error;
          current.retryable = false;
        } else {
          if (!await save()) return false;
          Object.assign(current, await this.sdkAuthorization.renewSdkAuthorization());
        }
      }
      if (!current.error || !current.retryable) current.nextRetryAt = null;
    } catch {
      current.error = "长桥 SDK 本地授权检查失败，请检查 SDK 配置、账户绑定与 macOS Keychain";
    }
    if (!await save()) return false;
    if (current.error) console.warn(current.error);
    return true;
  }

  async read(): Promise<CollectionStatus> {
    const now = this.clock.now();
    const day = shanghaiDay(now);
    const [state, sources, today, baseline, cycle] = await Promise.all([
      this.store.readCollectionState(), this.sources.list(), this.observations.readTrendObservation(day),
      this.observations.readBaseline(day), this.refreshState.read(),
    ]);
    const targets = sources.filter(isRefreshableAssetSource);
    const nextFull = cycle.attemptedAt ? Date.parse(cycle.attemptedAt) + COLLECTION_INTERVAL_MS : now.getTime();
    const retry = cycle.attemptedAt && state?.cycleAt === cycle.attemptedAt && state.nextRetryAt &&
      sources.some(source => state.retrySourceIds.includes(source.id) && sourceNeedsRetry(source, cycle.attemptedAt!))
      ? Date.parse(state.nextRetryAt) : Infinity;
    return {
      state,
      health: !state ? "unknown" : now.getTime() - Date.parse(state.checkedAt) < 3 * 60_000 ? "running" : "stopped",
      day,
      nextCollectionAt: targets.length ? new Date(Math.min(nextFull, retry)).toISOString() : null,
      firstCompleteAt: baseline?.complete && (baseline.status ?? "complete") === "complete" ? baseline.capturedAt : null,
      sources: targets.map(source => {
        const observation = today?.sources.find(row => row.sourceId === source.id && row.complete &&
          (row.status ?? "complete") === "complete" && shanghaiDay(row.capturedAt) === day);
        const { status, lastSuccessfulAt, error, diagnostic } = source.sync;
        return {
          id: source.id,
          kind: source.kind,
          label: source.displayName || source.label,
          observedAt: observation?.capturedAt ?? null,
          sync: { status, lastSuccessfulAt, error, diagnostic },
        };
      }),
    };
  }

  async run(): Promise<void> {
    const token = randomUUID();
    const now = this.clock.now().toISOString();
    if (!await this.store.claimCollection(token, now)) return;
    let state = initialCollectionState(now);
    const save = () => this.store.saveCollectionState(state, token, this.clock.now().toISOString());
    try {
      const previous = await this.store.readCollectionState();
      state = { ...state, ...previous, checkedAt: now, error: null };
      if (!await save() || !await this.maintainSdkAuthorization(state, now, save)) return;
      const report = await this.synchronization.request({ intent: { reason: "interval" } });
      const cycle = await this.refreshState.read();
      if (state.cycleAt !== cycle.attemptedAt) {
        state = { ...state, cycleAt: cycle.attemptedAt, retryRound: 0, retryPrepared: false, retrySourceIds: [], nextRetryAt: null };
      }
      const batchActive = cycle.inProgressAt !== null &&
        Date.parse(now) - Date.parse(cycle.inProgressAt) < fullRefreshLeaseMs();
      // 网页批次完成后再建立补试计划；过期的在途标记也不能永久阻止补试。
      if (cycle.attemptedAt && !batchActive && !state.retryPrepared) {
        state.retryPrepared = true;
        state.retrySourceIds = (await this.sources.list()).filter(source =>
          sourceNeedsRetry(source, cycle.attemptedAt!)).map(source => source.id);
        if (state.retrySourceIds.length) state.nextRetryAt = new Date(Date.parse(cycle.attemptedAt) + RETRY_OFFSETS[0]).toISOString();
      }
      if (!report.skipped) {
        state.report = report;
        state.reportAt = this.clock.now().toISOString();
        if (report.successCount > 0 && report.failureCount === 0 && !report.supersededCount) state.lastFullSuccessAt = this.clock.now().toISOString();
      } else if (report.skipped === "not-due" && state.nextRetryAt && state.nextRetryAt <= now && state.retrySourceIds.length) {
        const unresolved = new Set((await this.sources.list()).filter(source =>
          sourceNeedsRetry(source, cycle.attemptedAt!)).map(source => source.id));
        const retryIds = state.retrySourceIds.filter(id => unresolved.has(id));
        const retryAt = this.clock.now().toISOString();
        state.retryRound++;
        state.retrySourceIds = retryIds;
        state.nextRetryAt = retryIds.length && state.retryRound < RETRY_OFFSETS.length && state.cycleAt
          ? new Date(Date.parse(state.cycleAt) + RETRY_OFFSETS[state.retryRound]).toISOString() : null;
        // 先占用本次补试机会；进程中断后仍按剩余计划执行，不反复重放本轮。
        if (!await save()) return;
        if (retryIds.length) {
          state.report = await this.synchronization.request({
            intent: { reason: "manual-source", sourceId: retryIds[0] }, sourceIds: retryIds,
          });
          state.reportAt = this.clock.now().toISOString();
          state.retrySourceIds = (await this.sources.list()).filter(source => retryIds.includes(source.id) &&
            sourceNeedsRetry(source, retryAt)).map(source => source.id);
          if (state.retrySourceIds.length === 0) state.nextRetryAt = null;
        }
      }
      if (!await save()) return;
      if (!state.formalCheckedAt || Date.parse(now) - Date.parse(state.formalCheckedAt) >= 15 * 60_000) {
        await this.settlement.run();
        state.formalCheckedAt = now;
        if (!await save()) return;
      }
      await this.dailyAssetHistory?.run();
      state.completedAt = this.clock.now().toISOString();
      state.checkedAt = state.completedAt;
      await save();
    } catch {
      state = { ...state, checkedAt: this.clock.now().toISOString(), error: "collection-failed" };
      if (!await save()) return;
      throw new Error("后台采集执行失败，请查看设置中的来源状态");
    } finally {
      await this.store.releaseCollection(token);
    }
  }
}
