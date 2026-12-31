import { createHash } from "node:crypto";
import type { AssetSourceSummary } from "@/domain/asset-sources";
import type { AssetExchangeRate } from "@/domain/assets";
import { isIsoInstant } from "@/shared/guards";
import { cryptoHistoryMembers } from "@/domain/crypto-history";
import { shanghaiDay } from "@/domain/daily-asset-snapshots";
import { projectSourceHistory } from "@/domain/source-history-projection";
import { latestReportingRates } from "@/domain/valuation";
import { scopeAssetObservations, type ScopedObservations } from "@/domain/total-asset-trend";
import type { AppServices } from "@/server/app-services";
import type { DailyAssetTrendObservation, ImportedAssetSourceHistoryObservation, OwnerSession } from "@/server/ports";
import { workbenchSource } from "@/server/workbench-pages";

// 先剔除晚于查询时刻或观测日的报价，再按币对择新。保留原始快照和历史金额，仅读取投影使用该规则。
function ratesThrough(rates: AssetExchangeRate[], now: Date, day?: string) {
  return rates.filter(rate => isIsoInstant(rate.observedAt) && Date.parse(rate.observedAt) <= now.getTime() &&
    (!day || shanghaiDay(rate.observedAt) <= day));
}

export function portfolioSourceAt(source: AssetSourceSummary, now: Date) {
  const { snapshot, ...rest } = workbenchSource(source);
  return { ...rest, snapshot: { ...snapshot, exchangeRates: ratesThrough(snapshot.exchangeRates, now) } };
}

export async function readCommon(services: AppServices) {
  const now = services.clock.now();
  const currentDay = shanghaiDay(now);
  const [stored, manualRecords, books] = await Promise.all([
    services.assetSources.list(),
    services.manualAssetRecords.list(),
    services.investmentBooks.readInvestmentBooks(),
  ]);
  const sources = stored.map(source => portfolioSourceAt(source, now));
  const { members, records, historyThroughDay, unassignedLegacyIds } = books;
  const state = { members, records, historyThroughDay, unassignedLegacyIds, scopeChanges: books.scopeChanges };
  return { now, currentDay, stored, sources, manualRecords, books, state };
}

export type Common = Awaited<ReturnType<typeof readCommon>>;

function digest(values: unknown[]) {
  return createHash("sha256").update(JSON.stringify(values)).digest("base64url");
}

export function revision(
  { currentDay, sources, manualRecords, state }: Common,
  history?: [DailyAssetTrendObservation[], ImportedAssetSourceHistoryObservation[]],
) {
  return digest([currentDay, sources, manualRecords, state, history]);
}

async function readHistory(services: AppServices, common: Common, includeInRevision: boolean) {
  const [observations, imported] = await Promise.all([
    services.dailyAssetSnapshots.listTrendObservations(),
    services.dailyAssetSnapshots.listImportedSourceHistoryObservations(),
  ]);
  return {
    revision: revision(common, includeInRevision ? [observations, imported] : undefined),
    ...projectPortfolioHistory(common, observations, imported),
  };
}

export function projectPortfolioHistory(
  common: Pick<Common, "sources" | "currentDay" | "manualRecords" | "now"> & { state: Pick<Common["state"], "members"> },
  observations: DailyAssetTrendObservation[], imported: ImportedAssetSourceHistoryObservation[],
) {
  const { sources, currentDay, state: { members }, manualRecords } = common;
  const scoped = scopeAssetObservations({
    observations: observations.map(row => row.exchangeRates?.length
      ? { ...row, exchangeRates: ratesThrough(row.exchangeRates, common.now, row.day) } : row),
    sources, currentDay, members, manualRecords,
  });
  const historyDays = projectSourceHistory(scoped, imported, "book");
  const valuationMembers = cryptoHistoryMembers(members, imported, observations);
  return { scoped, imported, historyDays, valuationMembers };
}

export function bookRatesByDay(scoped: ScopedObservations) {
  return Object.fromEntries(scoped.map(({ observation }) => [
    observation.day, latestReportingRates(observation.exchangeRates),
  ]));
}

export type History = Awaited<ReturnType<typeof readHistory>> & {
  projected?: DailyAssetTrendObservation[];
};

// 页面和路由可能分属不同服务端模块。只在同一服务实例内短暂保留一份首屏历史。
export interface PortfolioHistoryCache {
  version(): string;
  pending?: { session: OwnerSession; key: string; version: string; history: History; timer: NodeJS.Timeout };
}

function clearPending(cache: PortfolioHistoryCache) {
  clearTimeout(cache.pending?.timer);
  cache.pending = undefined;
}

export async function portfolioHistory(
  services: AppServices, session: OwnerSession, common: Common,
  phase: "initial" | "overview" | "performance" | "details" | "both",
): Promise<History> {
  const cache = services.portfolioHistory;
  // 资产首屏没读历史，补齐两页和主动刷新都要直接读取，版本仍按公共输入计算。
  if (!cache || phase === "both") {
    if (cache?.pending?.session === session) clearPending(cache);
    return readHistory(services, common, phase !== "both");
  }

  const { currentDay, stored, manualRecords, state } = common;
  // 服务端另核对未裁剪的账户和权限，不能将凭证引用或权限放进客户端 revision。
  const key = digest([session.ownerId, currentDay, stored, manualRecords, state]);
  const version = cache.version();
  const pending = cache.pending;
  if (pending?.session === session) {
    const hit = phase !== "initial" && pending.key === key && pending.version === version;
    // 只有从总览预取收益后还要补一批明细。请求中断或未继续预取时限时释放。
    if (!hit || phase !== "performance") clearPending(cache);
    if (hit) return pending.history;
  }

  const history = await readHistory(services, common, true);
  if (phase === "initial" && version === cache.version()) {
    clearPending(cache);
    const timer = setTimeout(() => { cache.pending = undefined; }, 15_000).unref();
    cache.pending = { session, key, version, history, timer };
  }
  return history;
}
