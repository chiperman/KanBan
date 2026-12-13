import { matchesSourceConnection } from "@/domain/asset-sources";
import type { AssetFullRefreshState, AssetSources, AssetSourceSummary, Clock, SourceRefreshLease } from "@/server/ports";

export const ASSET_SOURCE_TIMEOUT_MS = 60_000;

export async function readRefreshSource(
  sources: AssetSources,
  expected: AssetSourceSummary,
  lease: () => SourceRefreshLease,
): Promise<AssetSourceSummary | "lease-lost" | "source-changed"> {
  const current = sources.refreshGuard
    ? await sources.refreshGuard.readOwned(lease())
    : (await sources.list()).find(source => source.id === expected.id);
  if (current === "lease-lost") return current;
  return current && matchesSourceConnection(current, expected) ? current : "source-changed";
}

export function fullRefreshLeaseMs(sourceTimeoutMs = ASSET_SOURCE_TIMEOUT_MS): number {
  return Math.max(sourceTimeoutMs + 5_000, 60_000);
}

/** 页面和状态查询沿用服务端 claim 的租约，过期标记仅保留作诊断。 */
export async function readAssetRefreshState(services: {
  assetFullRefreshState: AssetFullRefreshState;
  clock: Clock;
}) {
  const state = await services.assetFullRefreshState.read();
  const startedAt = state.inProgressAt === null ? NaN : Date.parse(state.inProgressAt);
  const active = Number.isFinite(startedAt) &&
    services.clock.now().getTime() - startedAt < fullRefreshLeaseMs();
  return { ...state, inProgressAt: active ? state.inProgressAt : null };
}
