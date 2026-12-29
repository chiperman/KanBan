import type { AppServices } from "@/server/app-services";
import { readAssetRefreshState } from "@/server/refresh/asset-refresh-state";

/** 同一次设置页渲染中，采集状态、数据检查和刷新注册共用原始读数。 */
export async function readSettingsAssets(services: AppServices, now: Date) {
  const [storedSources, observations, fullRefreshState] = await Promise.all([
    services.assetSources.list(),
    services.dailyAssetSnapshots.listTrendObservations(),
    readAssetRefreshState(services),
  ]);
  const collection = await services.backgroundCollection?.read({
    now, sources: storedSources, observations, attemptedAt: fullRefreshState.attemptedAt,
  });
  return { storedSources, observations, fullRefreshState, collection };
}
