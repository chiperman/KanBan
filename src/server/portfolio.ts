import { projectSourceHistory } from "@/domain/source-history-projection";
import { createHash } from "node:crypto";
import { cryptoHistoryMembers } from "@/domain/crypto-history";
import { shanghaiDay } from "@/domain/daily-asset-snapshots";
import {
  analyzeInvestmentBook,
  automaticBookValues,
  findBookVoidCheck,
  INVESTMENT_BOOKS,
  linkedFundingRecordIds,
  manualSourceBookAssetHistory,
} from "@/domain/investment-books";
import { trendRangeBounds } from "@/domain/investment-performance-trend";
import { parseManualAssetRecordDay } from "@/domain/manual-asset-records";
import { projectTotalAssetTrendObservations, scopeAssetObservations } from "@/domain/total-asset-trend";
import { latestReportingRates } from "@/domain/valuation";
import type { AppServices } from "@/server/app-services";
import type { PageSearchParams } from "@/server/auth/canonical-origin";
import { readAssetRefreshState } from "@/server/refresh/asset-refresh-state";
import { assetRefreshRegistration, readProfitColorScheme, workbenchSource } from "@/server/workbench-pages";
import { balanceReview } from "@/ui/balance-review";
import { prepareOverviewTrend } from "@/ui/daily-overview/model";
import { snapshotHistory, snapshotWindowStart } from "@/ui/daily-overview/snapshots";

type Entry = "overview" | "assets" | "performance";

async function readInputs(services: AppServices, entry: Entry | "both", completing = false) {
  const now = services.clock.now();
  const currentDay = shanghaiDay(now);
  const [stored, manualRecords, books, observations, imported] = await Promise.all([
    services.assetSources.list(),
    services.manualAssetRecords.list(),
    services.investmentBooks.readInvestmentBooks(),
    entry === "assets" && !completing ? [] : services.dailyAssetSnapshots.listTrendObservations(),
    entry === "assets" && !completing ? [] : services.dailyAssetSnapshots.listImportedSourceHistoryObservations(),
  ]);
  const sources = stored.map(workbenchSource);
  const { members, records, historyThroughDay, unassignedLegacyIds } = books;
  const state = { members, records, historyThroughDay, unassignedLegacyIds, scopeChanges: books.scopeChanges };
  // 预取按首屏读过的输入核对版本，跨请求补齐的快照还依赖导入校准记录。
  const sharedHistory = entry === "overview" || entry === "performance" ? [observations, imported] : undefined;
  const revision = createHash("sha256")
    .update(JSON.stringify([currentDay, sources, manualRecords, state, sharedHistory])).digest("base64url");
  const scoped = scopeAssetObservations({ observations, sources, currentDay, members, manualRecords });
  const historyDays = projectSourceHistory(scoped, imported, "book");
  const valuationMembers = cryptoHistoryMembers(members, imported, observations);
  return { now, currentDay, stored, sources, manualRecords, books, state, revision, scoped, imported, historyDays, valuationMembers };
}

type Inputs = Awaited<ReturnType<typeof readInputs>>;

function overviewData({ now, currentDay, sources, state, manualRecords, scoped, imported, historyDays, valuationMembers }: Inputs, recent = false) {
  const { members, records } = state;
  const projected = projectTotalAssetTrendObservations(scoped, imported);
  const month = recent && trendRangeBounds("1m", currentDay);
  const since = month ? snapshotWindowStart(projected, month.startDay) : undefined;
  const days = new Set([currentDay, ...projected.map(row => row.day)]);
  // 总览只比较实际观测端点。收益图还需要缺口、沿用值和当日同步时间。
  const ledgers = INVESTMENT_BOOKS.map(({ id }) => {
    const { book, members: roster, points, scopeChanges } = analyzeInvestmentBook({
      state, bookId: id, sources, manualRecords, currentDay,
      automaticValues: automaticBookValues(id, valuationMembers, scoped, undefined, records, historyDays),
    });
    return {
      book, members: roster,
      scopeChanges: scopeChanges.map(({ day, amount }) => ({ day, amount })),
      points: points.filter(point => days.has(point.day)).map(({ day, total, netInvestment }) => ({ day, total, netInvestment })),
    };
  });
  return {
    currentObservedAt: now.toISOString(),
    history: prepareOverviewTrend(projected, currentDay, members),
    snapshots: snapshotHistory(projected, ledgers, since),
    review: sources.flatMap(source => {
      if (source.kind !== "manual") return [];
      const row = balanceReview(manualRecords.filter(record => record.sourceId === source.id));
      return row ? [row] : [];
    }).sort((a, b) => b.day.localeCompare(a.day))[0],
  };
}

function calendarBalances({ scoped, historyDays }: Inputs) {
  const days = new Map(scoped.map(({ observation, byId }) => [observation.day, byId]));
  for (const [day, sources] of historyDays) days.set(day, sources);
  return Object.fromEntries(Array.from(days, ([day, byId]) => [
    day,
    Array.from(byId.values(), ({ sourceId, label, total, complete, status }) => ({ sourceId, label, total, complete, status })),
  ]));
}

async function performanceData(
  services: AppServices, inputs: Inputs, query: Awaited<PageSearchParams> = {}, withCalendar = true,
) {
  const { books, state, scoped, currentDay } = inputs;
  const { records, unassignedLegacyIds } = state;
  const unassigned = new Set(unassignedLegacyIds);
  const linked = unassigned.size ? linkedFundingRecordIds(books) : null;
  const book = INVESTMENT_BOOKS.find(row => row.id === query.book);
  let initialRecordDay: string | undefined;
  if (query.recordDay) {
    try {
      const day = parseManualAssetRecordDay(query.recordDay);
      if (day <= currentDay) initialRecordDay = day;
    } catch { /* 无效核对日期沿用全部历史。 */ }
  }
  return {
    state,
    ledgers: INVESTMENT_BOOKS.map(({ id }) => ({
      bookId: id, automaticValues: automaticBookValues(id, inputs.valuationMembers, scoped, currentDay, records, inputs.historyDays),
    })),
    ratesByDay: Object.fromEntries(scoped.map(({ observation }) => [
      observation.day, latestReportingRates(observation.exchangeRates),
    ])),
    snapshots: withCalendar ? calendarBalances(inputs) : undefined,
    unassignedCashflows: unassigned.size
      ? (await services.investmentCashflows.list()).filter(flow => unassigned.has(flow.id)) : [],
    linkedRecordIds: linked ? records.filter(row => !row.voidedAt && linked.has(row.id)).map(row => row.id) : [],
    voidCheck: book ? await findBookVoidCheck(records, book.id, query.voidCheck) : undefined,
    initialRecordDay,
    checkSourceId: typeof query.recordSource === "string" ? query.recordSource : undefined,
  };
}

// 首屏仅生成当前视图。资产列表只需公共数据，自动来源的走势到详情页再读。
export async function readPortfolio(services: AppServices, entry: Entry | "both", query?: Awaited<PageSearchParams>) {
  const [inputs, refresh, profitColorScheme] = await Promise.all([
    readInputs(services, entry), readAssetRefreshState(services), readProfitColorScheme(),
  ]);
  const { currentDay, stored, sources, manualRecords, state, revision } = inputs;
  const recent = entry === "overview" && !query?.range && !query?.day;
  const calendar = entry === "both" || query?.view === "records";
  return {
    currentDay, sources, manualRecords, profitColorScheme, revision,
    registration: assetRefreshRegistration(refresh, stored),
    members: state.members,
    bookHistory: Object.fromEntries(sources.filter(source => source.kind === "manual").map(source =>
      [source.id, manualSourceBookAssetHistory({ state, source, currentDay })])),
    overview: entry === "overview" || entry === "both" ? overviewData(inputs, recent) : undefined,
    performance: entry === "performance" || entry === "both" ? await performanceData(services, inputs, query, calendar) : undefined,
  };
}

export async function readRelatedViews(
  services: AppServices, view: "overview" | "performance" | "both" | "details",
  { before, calendar }: { before?: string; calendar: boolean },
) {
  // 版本按首屏入口核对。收益分析与明细分批传输，两次都必须与总览使用相同的输入。
  const entry = view === "both" ? "assets" : view === "overview" ? "performance" : "overview";
  const inputs = await readInputs(services, entry, true);
  return {
    revision: inputs.revision,
    earlier: before && view === "details" ? snapshotHistory(projectTotalAssetTrendObservations(
      inputs.scoped.filter(({ observation }) => observation.day < before), inputs.imported,
    )).rows : undefined,
    calendar: view === "details" || (calendar && view === "overview") ? calendarBalances(inputs) : undefined,
    overview: view === "overview" || view === "both" ? overviewData(inputs) : undefined,
    performance: view === "performance" || view === "both"
      ? await performanceData(services, inputs, {}, view === "both") : undefined,
  };
}

export type PortfolioData = Awaited<ReturnType<typeof readPortfolio>>;
export type RelatedViews = Awaited<ReturnType<typeof readRelatedViews>>;
