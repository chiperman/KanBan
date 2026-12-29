import { randomUUID } from "node:crypto";
import { unavailableSourceMessage } from "@/domain/asset-source-kinds";
import { isRefreshableAssetSource } from "@/domain/asset-sources";
import {
  abortableSyncDelay,
  abortableSyncOperation,
  AssetRequestError,
  AssetSourcePluginExecutionError,
  assetSyncErrorMessage,
  diagnoseAssetSyncError,
  withManagedAssetRetry,
  ASSET_SYNC_ATTEMPT_LIMIT,
} from "@/server/asset-sync-diagnostics";
import type {
  AssetRefreshMode,
  AssetSourceRefresher,
  AssetSourceRefreshResult,
  AssetSyncAttempt,
  AssetSyncDiagnostic,
  AssetSourceSummary,
  AssetSources,
  Clock,
  SecretStore,
} from "@/server/ports";
import { isLongbridgeExternalReference, LongbridgeReconnectRequired, requireLongbridgeCli } from "@/server/asset-sources/longbridge-connection";
import { readRefreshSource } from "./asset-refresh-state";

export type SourceRefreshOutcome = "success" | "failure" | "superseded";

/** 执行单来源刷新，集中处理凭证、重试、超时与同步诊断。 */
export class SourceRefreshExecutor {
  constructor(
    private readonly sources: AssetSources,
    private readonly secrets: SecretStore,
    private readonly clock: Clock,
    private readonly refresher: AssetSourceRefresher,
    private readonly sourceTimeoutMs: number,
  ) {}

  async execute(
    source: AssetSourceSummary,
    mode: AssetRefreshMode,
    attemptedAt: string,
  ): Promise<SourceRefreshOutcome> {
    const credentialReference = source.credentialReference;
    if (credentialReference === null || !isRefreshableAssetSource(source)) return "superseded";
    const usesExternalReference = source.kind === "longbridge" &&
      isLongbridgeExternalReference(credentialReference);
    const guard = this.sources.refreshGuard;
    const token = randomUUID();
    const lease = () => ({ sourceId: source.id, token, now: this.clock.now().toISOString() });
    if (guard && !await guard.claim({ ...lease(), leaseMs: this.sourceTimeoutMs + 5_000 })) return "superseded";
    const currentVersion = async () => {
      const current = await readRefreshSource(this.sources, source, lease);
      return typeof current === "string" ? null : current;
    };
    const save = async (next: AssetSourceSummary, result: AssetRefreshMode | "failure") => {
      if (guard) return guard.commit({ ...lease(), source: next, result });
      await this.sources.update(next);
      return true;
    };
    const controller = new AbortController();
    const startedAt = performance.now();
    const timeout = setTimeout(() => {
      controller.abort(new DOMException("Source refresh budget exhausted", "TimeoutError"));
    }, this.sourceTimeoutMs);
    try {
      for (let attempt = 1; attempt <= 3; attempt++) {
        const attemptController = new AbortController();
        const signal = AbortSignal.any([controller.signal, attemptController.signal]);
        const assertCurrent = async () => {
          signal.throwIfAborted();
          if (await currentVersion() === null) throw new DOMException("Source was replaced", "AbortError");
          signal.throwIfAborted();
        };
        const attemptStartedAt = performance.now();
        const attemptAt = this.clock.now().toISOString();
        let stage: AssetSyncDiagnostic["stage"] = "credentials";
        let result: AssetSourceRefreshResult | undefined;
        let failure: unknown;
        try {
          result = await abortableSyncOperation(signal, async () => {
            await assertCurrent();
            if (usesExternalReference) requireLongbridgeCli(credentialReference, source.accountId);
            this.refresher.assertAvailable?.(source);
            const credentials = usesExternalReference
              ? credentialReference
              : await this.secrets.get(credentialReference);
            if (!usesExternalReference) await assertCurrent();
            if (credentials === null) throw new Error("只读凭证不可用");
            stage = "refresh";
            return withManagedAssetRetry(() => this.refresher.refresh({
              source, credentials, mode, attemptedAt, signal,
              persistCredentials: async (value) => {
                if (usesExternalReference) return;
                await assertCurrent();
                try { await this.secrets.replace(credentialReference, value); }
                catch (error) { stage = "persist"; throw error; }
              },
            }));
          });
        } catch (error) {
          failure = error;
        } finally {
          attemptController.abort();
        }
        const durationMs = Math.max(0, Math.round(performance.now() - attemptStartedAt));
        const current = await currentVersion();
        if (current === null) return "superseded";
        const diagnostic = result === undefined
          ? diagnoseAssetSyncError(failure, stage, durationMs) : null;
        const record: AssetSyncAttempt = {
          attemptedAt: attemptAt, mode, attempt,
          outcome: result === undefined ? "failure" : "success",
          durationMs, diagnostic,
        };
        const recentAttempts = [...(current.sync.recentAttempts ?? []), record].slice(-ASSET_SYNC_ATTEMPT_LIMIT);
        // A quote update cannot repair a failed balance/position observation.
        const retainHoldingsFailure = mode === "prices" && current.sync.status === "expired" &&
          (current.sync.failedMode === "holdings" || current.sync.failedMode === "all");
        if (result !== undefined) {
          const saved = await save({
            ...current, snapshot: result.snapshot,
            sync: retainHoldingsFailure ? {
              ...current.sync, lastAttemptAt: attemptedAt, recentAttempts,
            } : {
              status: "current", lastSuccessfulAt: result.snapshot.syncedAt,
              lastAttemptAt: attemptedAt, error: null, failedMode: null,
              diagnostic: null, recentAttempts,
            },
          }, mode);
          return saved ? "success" : "superseded";
        }
        const saved = await save({
          ...current,
          sync: retainHoldingsFailure ? {
            ...current.sync, lastAttemptAt: attemptedAt, recentAttempts,
          } : {
            ...current.sync, status: "expired", lastAttemptAt: attemptedAt,
            error: failure instanceof LongbridgeReconnectRequired ? failure.message
              : diagnostic?.category === "plugin-unavailable"
                ? unavailableSourceMessage(source.kind)
                : assetSyncErrorMessage(diagnostic!),
            failedMode: mode,
            diagnostic, recentAttempts,
          },
        }, "failure");
        if (!saved) return "superseded";
        if (!diagnostic!.retryable || attempt === 3 || controller.signal.aborted) return "failure";
        const retryAfterMs = failure instanceof AssetRequestError || failure instanceof AssetSourcePluginExecutionError
          ? failure.retryAfterMs : null;
        const delay = Math.max(500 * 2 ** (attempt - 1), retryAfterMs ?? 0);
        const remaining = this.sourceTimeoutMs - (performance.now() - startedAt);
        if (delay >= remaining) return "failure";
        try { await abortableSyncDelay(delay, controller.signal); }
        catch { return "failure"; }
      }
      return "failure";
    } finally {
      clearTimeout(timeout);
      controller.abort();
      if (guard) await guard.release(lease());
    }
  }
}
