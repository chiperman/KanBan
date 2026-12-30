import { randomUUID } from "node:crypto";
import { compareObservationTimes } from "@/domain/asset-history";
import { FULL_REFRESH_INTERVAL_MS } from "@/shared/asset-refresh-policy";
import { isRefreshableAssetSource } from "@/domain/asset-sources";
import { shanghaiDay } from "@/domain/daily-asset-snapshots";
import { fullRefreshLeaseMs } from "@/server/refresh/asset-refresh-state";
import type { AssetFullRefreshState, AssetRefreshReport, AssetSourceSummary, AssetSourceSyncState, AssetSources, AssetSynchronization, Clock, DailyAssetSnapshots, DailyAssetTrendObservation, FormalDailySettlementRunner } from "@/server/ports";

const RETRY_OFFSETS = [5 * 60_000, 15 * 60_000];

function sourceNeedsRetry(source: AssetSourceSummary, attemptedAt: string): boolean {
  return isRefreshableAssetSource(source) &&
    (source.sync.status === "expired" || compareObservationTimes(source.sync.lastAttemptAt, attemptedAt) < 0);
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
}

export function initialCollectionState(checkedAt: string, previous?: CollectionState): CollectionState {
  return {
    checkedAt, completedAt: previous?.completedAt ?? null, formalCheckedAt: previous?.formalCheckedAt ?? null,
    report: null, reportAt: null, lastFullSuccessAt: null, error: null,
    cycleAt: null, retryRound: 0, retryPrepared: false, retrySourceIds: [], nextRetryAt: null,
  };
}

export interface BackgroundCollectionStore {
  hasSettledRefreshCycle(attemptedAt: string): Promise<boolean>;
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
  ) {}

  async read({ now, sources, observations, attemptedAt }: {
    now: Date;
    sources: readonly AssetSourceSummary[];
    observations: readonly DailyAssetTrendObservation[];
    attemptedAt: string | null;
  }): Promise<CollectionStatus> {
    const day = shanghaiDay(now);
    const today = observations.find(row => row.day === day);
    const [state, baseline] = await Promise.all([
      this.store.readCollectionState(), this.observations.readBaseline(day),
    ]);
    const targets = sources.filter(isRefreshableAssetSource);
    const nextFull = attemptedAt ? Date.parse(attemptedAt) + FULL_REFRESH_INTERVAL_MS : now.getTime();
    const retry = attemptedAt && state?.cycleAt === attemptedAt && state.nextRetryAt &&
      sources.some(source => state.retrySourceIds.includes(source.id) && sourceNeedsRetry(source, attemptedAt))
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

  private async sourcesIdle(state: CollectionState): Promise<boolean> {
    // 仅跳过已建立补试计划且无需补试的同一轮。网页可在两次检查之间改变周期。
    if (!state.cycleAt || !state.retryPrepared || state.nextRetryAt !== null) return false;
    if (!await this.store.hasSettledRefreshCycle(state.cycleAt)) return false;
    return this.clock.now().getTime() - Date.parse(state.cycleAt) < FULL_REFRESH_INTERVAL_MS;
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
      if (!await save()) return;
      if (!await this.sourcesIdle(state)) {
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
