import type {
  AssetRefreshIntent,
  AssetRefreshReport,
} from "@/server/ports";
import { manualRefreshReportSatisfies } from "@/domain/asset-refresh-manual";
import { FULL_REFRESH_INTERVAL_MS } from "@/shared/asset-refresh-policy";
import { isRefreshableAssetSource } from "@/domain/asset-sources";

export interface RefreshableAssetSource {
  id: string;
  kind: string;
  lifecycle?: "connected" | "disconnected";
  credentialAvailable?: boolean;
  credentialReference?: string | null;
  displayName?: string;
  sync?: NonNullable<AssetRefreshReport["sourceResults"]>[number]["sync"];
}

type SourceSync = NonNullable<RefreshableAssetSource["sync"]>;

function syncResult(sync: SourceSync) {
  return sync.error !== null ? "error" : sync.status === "current" ? "success" : "idle";
}

function latestSync(current: SourceSync | undefined, incoming: SourceSync): SourceSync {
  if (!current) return incoming;
  const previous = Date.parse(current.lastAttemptAt);
  const next = Date.parse(incoming.lastAttemptAt);
  if (next < previous || !Number.isFinite(next)) return current;
  // 同一批次的重试共用开始时间。成功后不会再发起该批次的下一次尝试。
  if (next === previous && syncResult(current) === "success") return current;
  return incoming;
}

function resultMessage(state: AssetRefreshCoordinatorState) {
  return state === "partial" ? "部分来源刷新失败" : state === "error" ? "刷新失败" : "";
}

export interface AssetRefreshPlanInput {
  now: Date;
  attemptedAt: string | null;
  canRefresh: boolean;
  visible: boolean;
  focused: boolean;
  intent: AssetRefreshIntent;
}

export interface AssetRefreshPlan {
  shouldRequest: boolean;
  nextAt: string | null;
}

/**
 * 客户端仅据此减少无效请求；一小时周期和批次互斥由服务端最终裁决。
 */
export function planAssetRefresh(input: AssetRefreshPlanInput): AssetRefreshPlan {
  const automatic = input.intent.reason !== "manual-global" &&
    input.intent.reason !== "manual-source";
  if (!input.canRefresh) return { shouldRequest: false, nextAt: null };
  if (!automatic) return { shouldRequest: true, nextAt: null };

  const previous = input.attemptedAt === null
    ? Number.NaN
    : Date.parse(input.attemptedAt);
  const nextAt = Number.isFinite(previous)
    ? new Date(previous + FULL_REFRESH_INTERVAL_MS).toISOString()
    : null;
  const due = !Number.isFinite(previous) || input.now.getTime() >= previous + FULL_REFRESH_INTERVAL_MS;
  return {
    shouldRequest: input.visible && input.focused && due,
    nextAt,
  };
}

export type AssetRefreshCoordinatorState =
  | "idle"
  | "planning"
  | "refreshing"
  | "success"
  | "partial"
  | "error";

export interface AssetRefreshStatus {
  state: AssetRefreshCoordinatorState;
  message: string;
  feedback: "manual" | "silent";
  intent: AssetRefreshIntent | null;
  sourceIds?: string[];
}

function idleStatus(): AssetRefreshStatus {
  return {
    state: "idle",
    message: "",
    feedback: "silent",
    intent: null,
  };
}

export interface AssetRefreshCoordinatorOptions {
  now: () => Date;
  request: (intent: AssetRefreshIntent) => Promise<AssetRefreshReport>;
  schedule: (callback: () => void, delayMs: number) => unknown;
  cancel: (handle: unknown) => void;
  readState?: () => Promise<{ attemptedAt: string | null; inProgressAt: string | null }>;
  onRecovered?: () => void;
  onReport?: (input: {
    intent: AssetRefreshIntent;
    report: AssetRefreshReport;
  }) => void;
}

export interface AssetRefreshRegistration {
  attemptedAt: string | null;
  inProgressAt?: string | null;
  sources: RefreshableAssetSource[];
  visible: boolean;
  focused: boolean;
  pageEntry: boolean;
}

interface RegisteredSource {
  source: RefreshableAssetSource;
  activity?: AssetRefreshStatus;
  request?: Promise<void>;
}

export class AssetRefreshCoordinator {
  private sources = new Map<string, RegisteredSource>();
  private cycle: { attemptedAt: string | null; running?: boolean } = { attemptedAt: null };
  private visible = false;
  private focused = false;
  private timer: unknown = null;
  private recoveryCheck: { timer: unknown } | null = null;
  private recovering = false;
  private fullRequest: Promise<void> | null = null;
  private fullRequestReport: AssetRefreshReport | null = null;
  private fullActivity = idleStatus();
  private readonly listeners = new Set<() => void>();
  private generation = 0;

  state: AssetRefreshCoordinatorState = "idle";
  message = "";
  feedback: "manual" | "silent" = "silent";
  lastIntent: AssetRefreshIntent | null = null;

  constructor(private readonly options: AssetRefreshCoordinatorOptions) {}

  get canRefresh(): boolean {
    for (const { source } of this.sources.values()) {
      if (isRefreshableAssetSource(source)) return true;
    }
    return false;
  }

  globalStatus(): AssetRefreshStatus {
    const activity = this.fullActivity;
    for (const entry of this.sources.values()) {
      if (entry.activity?.state === "refreshing") return { ...activity, state: "refreshing" };
    }
    if (activity.state === "refreshing" || !activity.sourceIds?.length) return activity;
    const results = activity.sourceIds
      .filter(id => this.sources.has(id) && isRefreshableAssetSource(this.sources.get(id)!.source))
      .map(id => this.sourceStatus(id));
    if (results.length === 0) return idleStatus();
    const failed = results.filter(result => result.state === "error").length;
    const succeeded = results.some(result => result.state === "success");
    const state = failed ? succeeded ? "partial" : "error" : succeeded ? "success" : "idle";
    return {
      ...activity,
      feedback: results.some(result => result.feedback === "manual") ? "manual" : activity.feedback,
      state,
      message: resultMessage(state),
    };
  }

  sourceStatus(sourceId: string): AssetRefreshStatus {
    const entry = this.sources.get(sourceId);
    if (this.fullActivity.state === "refreshing" && entry && isRefreshableAssetSource(entry.source)) {
      return this.fullActivity;
    }
    return entry?.activity ?? idleStatus();
  }

  failedSources(): RefreshableAssetSource[] {
    const failed: RefreshableAssetSource[] = [];
    for (const { source, activity } of this.sources.values()) {
      if (source.kind === "manual" || source.lifecycle === "disconnected" || activity?.state === "success") continue;
      if (activity?.state === "error" || source.sync?.error != null || source.sync?.status === "expired") {
        failed.push(source);
      }
    }
    return failed;
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  register(registration: AssetRefreshRegistration): Promise<void> {
    this.setSources(registration.sources);
    this.hydrate(registration);
    this.setBrowserState({
      visible: registration.visible,
      focused: registration.focused,
    });
    return registration.pageEntry
      ? this.request({ reason: "page-entry" })
      : Promise.resolve();
  }

  hydrate(state: { attemptedAt: string | null; inProgressAt?: string | null }): void {
    const running = state.inProgressAt === undefined ? undefined : state.inProgressAt !== null;
    this.observeCycle(state.attemptedAt ?? state.inProgressAt ?? null, running);
    if (!this.fullRequest) this.updateRecovery();
    this.updateAggregate();
    this.scheduleNext();
    this.notify();
  }

  private observeCycle(attemptedAt: string | null, running?: boolean): void {
    if (!attemptedAt) {
      if (!this.canRefresh) this.cycle = { attemptedAt: null };
      return;
    }
    const next = Date.parse(attemptedAt);
    const previous = this.cycle.attemptedAt === null ? -Infinity : Date.parse(this.cycle.attemptedAt);
    if (!Number.isFinite(next) || next < previous) return;
    if (next > previous) this.cycle = { attemptedAt, running };
    else if (running !== undefined && this.cycle.running !== false) this.cycle.running = running;
  }

  private updateRecovery(): void {
    const recovering = this.cycle.running === true && this.canRefresh;
    if (recovering) {
      this.fullActivity = { ...idleStatus(), state: "refreshing" };
      this.lastIntent = null;
    } else if (this.recovering) {
      this.fullActivity = idleStatus();
    }
    this.recovering = recovering;
    this.scheduleRecoveryCheck();
  }

  setSources(sources: RefreshableAssetSource[]): void {
    const next = new Map<string, RegisteredSource>();
    for (const source of sources) {
      const entry = this.sources.get(source.id);
      if (!entry || entry.source.kind !== source.kind ||
          !isRefreshableAssetSource(source) || !isRefreshableAssetSource(entry.source)) {
        next.set(source.id, { source });
        continue;
      }
      const oldSync = entry.source.sync;
      const sync = source.sync ? latestSync(oldSync, source.sync) : oldSync;
      entry.source = { ...source, sync };
      if (sync && sync !== oldSync && entry.activity && entry.activity.state !== "refreshing") {
        const state = syncResult(sync);
        entry.activity = { ...entry.activity, state, message: resultMessage(state) };
      }
      next.set(source.id, entry);
    }
    this.sources = next;
    if (this.recovering && !this.canRefresh) this.updateRecovery();
    this.updateAggregate();
    this.scheduleNext();
    this.notify();
  }

  setBrowserState(state: { visible: boolean; focused: boolean }): void {
    this.visible = state.visible;
    this.focused = state.focused;
    // 可见性和焦点只影响定时器，不改变刷新状态。
    this.scheduleNext();
  }

  reconsiderForeground(state: {
    visible: boolean;
    focused: boolean;
  }): Promise<void> {
    this.setBrowserState(state);
    return this.request({ reason: "foreground" });
  }

  /** 停止尚未开始的自动计划；已发出的服务端请求允许自行结束。 */
  clear(): void {
    this.generation += 1;
    this.sources.clear();
    this.cycle = { attemptedAt: null };
    this.clearTimer();
    this.clearRecoveryTimer();
    this.recovering = false;
    this.fullRequest = null;
    this.fullRequestReport = null;
    this.fullActivity = idleStatus();
    this.state = "idle";
    this.message = "";
    this.feedback = "silent";
    this.lastIntent = null;
    this.notify();
  }

  dismissFeedback(): void {
    if (this.state === "refreshing") return;
    this.fullActivity = idleStatus();
    for (const entry of this.sources.values()) delete entry.activity;
    this.lastIntent = null;
    this.updateAggregate();
    this.notify();
  }

  request(intent: AssetRefreshIntent): Promise<void> {
    if (this.recovering) return Promise.resolve();
    const plan = planAssetRefresh({
      now: this.options.now(),
      attemptedAt: this.cycle.attemptedAt,
      canRefresh: this.canRefresh,
      visible: this.visible,
      focused: this.focused,
      intent,
    });
    if (!plan.shouldRequest) return Promise.resolve();

    const generation = this.generation;
    const targets = this.sources;
    const target = intent.reason === "manual-source" ? targets.get(intent.sourceId) : undefined;
    if (intent.reason === "manual-source" && (!target || !isRefreshableAssetSource(target.source))) return Promise.resolve();
    const isCurrent = () => generation === this.generation &&
      (intent.reason !== "manual-source" || this.sources.get(intent.sourceId) === target);
    if (this.fullRequest !== null) {
      if (intent.reason !== "manual-global" && intent.reason !== "manual-source") return this.fullRequest;
      const ids = intent.reason === "manual-source" ? [intent.sourceId] : undefined;
      return this.fullRequest.then(() => {
        if (!isCurrent()) return;
        if (!this.fullRequestReport || !manualRefreshReportSatisfies(this.fullRequestReport, ids)) {
          return this.request(intent);
        }
      });
    }
    if (target?.request) return target.request;

    const startedAt = this.options.now().toISOString();
    if (intent.reason !== "manual-source") this.fullRequestReport = null;
    const activity: AssetRefreshStatus = {
      state: "refreshing",
      message: "",
      feedback: intent.reason === "manual-global" ||
        intent.reason === "manual-source"
        ? "manual"
        : "silent",
      intent,
    };
    const setActivity = (status: AssetRefreshStatus) => {
      if (target) target.activity = status;
      else {
        this.fullActivity = status;
        if (status.state !== "refreshing") this.updateRecovery();
      }
    };
    setActivity(activity);
    this.lastIntent = intent;
    this.updateAggregate();
    this.notify();
    let promise!: Promise<void>;
    promise = this.options.request(intent).then(
      (report) => {
        if (!isCurrent()) return;
        const previousAttempt = this.cycle.attemptedAt;
        if (intent.reason !== "manual-source") {
          this.fullRequestReport = report;
          if (report.attemptedAt || !report.skipped || report.skipped === "in-progress") {
            this.observeCycle(report.attemptedAt ?? startedAt, report.skipped === "in-progress");
          }
        }
        if (report.skipped !== undefined) {
          setActivity(idleStatus());
          this.lastIntent = null;
          this.updateAggregate();
          this.scheduleNext();
          this.notify();
          // 另一页或后台已完成更新。只在服务端批次比本页新时重读，不重复采集。
          if (report.skipped === "not-due" && this.cycle.attemptedAt !== previousAttempt) {
            this.options.onRecovered?.();
          }
          return;
        }
        const resultState = report.failureCount === 0
          ? "success"
          : intent.reason === "manual-source" || report.successCount === 0
            ? "error"
            : "partial";
        const terminal: AssetRefreshStatus = {
          state: resultState,
          message: resultMessage(resultState),
          feedback: activity.feedback,
          intent,
          ...(intent.reason === "manual-source" || !report.sourceResults ? {} : {
            sourceIds: report.sourceResults.map(result => result.sourceId),
          }),
        };
        setActivity(terminal);
        for (const result of report.sourceResults ?? []) {
          const entry = targets.get(result.sourceId);
          if (!entry || this.sources.get(result.sourceId) !== entry || !isRefreshableAssetSource(entry.source)) continue;
          const sync = result.sync && latestSync(entry.source.sync, result.sync);
          if (sync) entry.source = { ...entry.source, sync };
          const state = result.outcome === "superseded" ? "idle"
            : sync ? syncResult(sync) : result.outcome === "success" ? "success" : "error";
          entry.activity = { state, message: resultMessage(state), feedback: activity.feedback, intent };
        }
        this.lastIntent = intent;
        this.updateAggregate();
        this.scheduleNext();
        this.options.onReport?.({ intent, report });
        this.notify();
      },
      () => {
        if (!isCurrent()) return;
        if (!target) {
          this.fullRequestReport = null;
          if (!this.cycle.running) this.observeCycle(startedAt);
        }
        const terminal: AssetRefreshStatus = {
          state: "error",
          message: "刷新请求未完成，原因尚未确认",
          feedback: activity.feedback,
          intent,
        };
        setActivity(terminal);
        this.lastIntent = intent;
        this.updateAggregate();
        this.scheduleNext();
        this.notify();
      },
    ).finally(() => {
      if (target) {
        if (target.request === promise) delete target.request;
      } else if (this.fullRequest === promise) {
        this.fullRequest = null;
      }
    });

    if (target) target.request = promise;
    else this.fullRequest = promise;
    return promise;
  }

  private updateAggregate(): void {
    const active = [this.fullActivity].filter(activity => activity.state === "refreshing");
    for (const { activity } of this.sources.values()) {
      if (activity?.state === "refreshing") active.push(activity);
    }
    if (active.length > 0) {
      this.state = "refreshing";
      this.message = "";
      this.feedback = active.some((activity) => activity.feedback === "manual")
        ? "manual"
        : "silent";
      return;
    }
    const global = this.globalStatus();
    const terminal = this.lastIntent?.reason === "manual-source" && global.state !== "partial" && global.state !== "error"
      ? this.sourceStatus(this.lastIntent.sourceId) : global;
    this.state = terminal.state;
    this.message = terminal.message;
    this.feedback = terminal.feedback;
    this.lastIntent = terminal.intent;
  }

  private scheduleNext(): void {
    this.clearTimer();
    const plan = planAssetRefresh({
      now: this.options.now(),
      attemptedAt: this.cycle.attemptedAt,
      canRefresh: this.canRefresh,
      visible: this.visible,
      focused: this.focused,
      intent: { reason: "interval" },
    });
    if (plan.nextAt === null || !this.visible || !this.focused) return;
    const delayMs = Date.parse(plan.nextAt) - this.options.now().getTime();
    if (delayMs <= 0) return;
    this.timer = this.options.schedule(() => {
      this.timer = null;
      void this.request({ reason: "interval" });
    }, delayMs);
  }

  private clearTimer(): void {
    if (this.timer === null) return;
    this.options.cancel(this.timer);
    this.timer = null;
  }

  private clearRecoveryTimer(): void {
    if (!this.recoveryCheck) return;
    this.options.cancel(this.recoveryCheck.timer);
    this.recoveryCheck = null;
  }

  private scheduleRecoveryCheck(): void {
    const readState = this.options.readState;
    if (!this.recovering || !readState) return this.clearRecoveryTimer();
    if (this.recoveryCheck) return;
    const check = { timer: this.options.schedule(async () => {
      if (this.recoveryCheck !== check) return;
      const cycle = this.cycle;
      try {
        const state = await readState().catch(() => null);
        if (!state || this.recoveryCheck !== check) return;
        if (cycle === this.cycle && state.attemptedAt === null && state.inProgressAt === null) {
          this.cycle = { attemptedAt: null };
        }
        this.hydrate(state);
        if (!this.recovering) this.options.onRecovered?.();
      } finally {
        if (this.recoveryCheck === check) {
          this.recoveryCheck = null;
          this.scheduleRecoveryCheck();
        }
      }
    }, 1_000) };
    this.recoveryCheck = check;
  }

  private notify(): void {
    this.listeners.forEach((listener) => listener());
  }
}
