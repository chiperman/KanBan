import { withQuoteRound } from "./reference-quote-round";
import { manualRefreshReportSatisfies } from "@/domain/asset-refresh-manual";
import type { AssetRefreshReport, AssetRefreshRequest, AssetSynchronization } from "@/server/ports";

export interface UnifiedRefreshPlan {
  kind: "unified";
  full: boolean;
  automatic: boolean;
  sourceIds: Set<string>;
}

export type RefreshPlan = UnifiedRefreshPlan;

interface RefreshJob extends UnifiedRefreshPlan, PromiseWithResolvers<AssetRefreshReport> {
  started: boolean;
}

function createJob(full: boolean, automatic: boolean, sourceIds: string[]): RefreshJob {
  return {
    kind: "unified", full, automatic, started: false, sourceIds: new Set(sourceIds),
    ...Promise.withResolvers<AssetRefreshReport>(),
  };
}

/** 每个来源至多一个手动任务。全量排队后停止接纳新任务，等待已启动的来源完成。 */
export class RefreshScheduler implements AssetSynchronization {
  private readonly sources = new Map<string, RefreshJob>();
  private full: RefreshJob | null = null;
  private drainScheduled = false;

  constructor(private readonly executeJob: (plan: RefreshPlan) => Promise<AssetRefreshReport>) {}

  request(input: AssetRefreshRequest): Promise<AssetRefreshReport> {
    const { intent } = input;
    if (intent.reason === "manual-global") return this.scheduleFull(false);
    if (intent.reason === "manual-source") {
      const sourceIds = input.sourceIds ?? [intent.sourceId];
      if (
        sourceIds.length === 0 ||
        sourceIds.some((sourceId) => sourceId.trim() === "")
      ) {
        return Promise.reject(new Error("资产来源无效"));
      }
      return this.scheduleSources(sourceIds);
    }
    return this.scheduleFull(true);
  }

  private scheduleFull(automatic: boolean): Promise<AssetRefreshReport> {
    if (this.full?.started) {
      return automatic
        ? this.full.promise
        : this.joinFull(this.full, () => this.scheduleFull(false));
    }

    if (!automatic) {
      // 同一轮尚未启动的单来源可直接升级，已启动的仍须完成写入。
      for (const [id, job] of this.sources) {
        if (job.started) continue;
        this.sources.delete(id);
        if (!this.full) {
          this.full = job;
          job.full = true;
          job.sourceIds.clear();
        } else {
          job.full = true;
          job.resolve(this.full.promise);
        }
      }
      if (this.full) this.full.automatic = false;
    }
    this.full ??= createJob(true, automatic, []);
    this.scheduleDrain();
    return this.full.promise;
  }

  private scheduleSources(sourceIds: string[]): Promise<AssetRefreshReport> {
    const requested = new Set(sourceIds);
    if (this.full && sourceIds.some(id => !this.sources.has(id))) {
      return this.joinFull(this.full, () => this.scheduleSources(sourceIds), requested);
    }

    const jobs = [...requested].map(id => {
      const existing = this.sources.get(id);
      if (existing) return existing;
      const job = createJob(false, false, [id]);
      this.sources.set(id, job);
      this.scheduleDrain();
      return job;
    });
    if (jobs.length === 1) return jobs[0].promise;
    return this.combine(jobs);
  }

  private async combine(jobs: RefreshJob[]): Promise<AssetRefreshReport> {
    const settled = await Promise.allSettled(jobs.map(job => job.promise));
    // 手动全量吸收了待启动目标时，整次请求以全量结果为准，旧任务的异常仅交给原请求。
    const full = jobs.find(job => job.full);
    if (full) return full.promise;
    const reports = settled.map(result => {
      if (result.status === "rejected") throw result.reason;
      return result.value;
    });
    const supersededCount = reports.reduce((n, report) => n + (report.supersededCount ?? 0), 0);
    return {
      successCount: reports.reduce((n, report) => n + report.successCount, 0),
      failureCount: reports.reduce((n, report) => n + report.failureCount, 0),
      sourceResults: reports.flatMap(report => report.sourceResults ?? []),
      ...(supersededCount ? { supersededCount } : {}),
    };
  }

  private joinFull(
    job: RefreshJob,
    retry: () => Promise<AssetRefreshReport>,
    sourceIds?: ReadonlySet<string>,
  ): Promise<AssetRefreshReport> {
    if (!job.automatic) return job.promise;
    return job.promise.then(
      (report) => manualRefreshReportSatisfies(report, sourceIds ? [...sourceIds] : undefined) ? report : retry(),
      () => retry(),
    );
  }

  private scheduleDrain(): void {
    if (this.drainScheduled) return;
    this.drainScheduled = true;
    queueMicrotask(() => {
      this.drainScheduled = false;
      // 同时启动的来源共享本轮参考报价，完成和错误分别交付。
      void withQuoteRound(async () => {
        for (const job of this.sources.values()) {
          if (!job.started) void this.start(job);
        }
        if (!this.sources.size && this.full && !this.full.started) void this.start(this.full);
      });
    });
  }

  private async start(job: RefreshJob): Promise<void> {
    job.started = true;
    try {
      job.resolve(await this.executeJob(job));
    } catch (error) {
      job.reject(error);
    } finally {
      if (job.full) this.full = null;
      else {
        for (const id of job.sourceIds) this.sources.delete(id);
        if (this.full && !this.sources.size) this.scheduleDrain();
      }
    }
  }
}
