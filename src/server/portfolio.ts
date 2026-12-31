import {
  analyzeInvestmentBook,
  automaticBookValues,
  bookBalanceSnapshots,
  findBookVoidCheck,
  INVESTMENT_BOOKS,
  linkedFundingRecordIds,
  manualSourceBookAssetHistory,
} from "@/domain/investment-books";
import { trendRangeBounds } from "@/domain/investment-performance-trend";
import { latestBalanceReview, parseManualAssetRecordDay } from "@/domain/manual-asset-records";
import { projectTotalAssetTrendObservations } from "@/domain/total-asset-trend";
import type { AppServices } from "@/server/app-services";
import { bookRatesByDay, portfolioHistory, readCommon, revision, type Common, type History } from "@/server/portfolio-inputs";
import type { OwnerSession } from "@/server/ports";
import type { PageSearchParams } from "@/server/auth/canonical-origin";
import { readAssetRefreshState } from "@/server/refresh/asset-refresh-state";
import { assetRefreshRegistration, readProfitColorScheme } from "@/server/workbench-pages";
import { prepareOverviewTrend } from "@/domain/overview-history";
import { snapshotHistory, snapshotWindowStart } from "@/domain/portfolio-snapshots";

type Entry = "overview" | "assets" | "performance";

type Inputs = Common & { history: History };

async function overviewData(services: AppServices, { now, currentDay, sources, state, manualRecords, history }: Inputs, recent = false) {
  const { members, records } = state;
  const { scoped, imported, historyDays, valuationMembers } = history;
  const projected = projectTotalAssetTrendObservations(scoped, imported);
  const month = recent && trendRangeBounds("1m", currentDay);
  const since = month ? snapshotWindowStart(projected, month.startDay) : undefined;
  if (since) history.projected = projected;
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
  const snapshots = snapshotHistory(projected, ledgers, since);
  const today = snapshots.rows.findLast(row => row.day === currentDay);
  const baseline = today && await services.dailyAssetSnapshots.readBaseline(currentDay);
  const ids = new Set(today?.sources.map(row => row.key));
  const first = baseline?.complete && snapshotHistory([baseline]).rows[0];
  const opening = first && first.day === currentDay && first.sources.length === ids.size &&
    first.sources.every(row => ids.has(row.key))
    ? { capturedAt: first.capturedAt, total: first.total } : undefined;
  return {
    opening,
    currentObservedAt: now.toISOString(),
    history: prepareOverviewTrend(projected, currentDay, members),
    snapshots,
    review: latestBalanceReview(sources, manualRecords),
  };
}

function calendarBalances({ history, state }: Inputs) {
  const { valuationMembers, scoped, historyDays } = history;
  return bookBalanceSnapshots(valuationMembers, scoped, state.records, historyDays);
}

async function performanceData(
  services: AppServices, inputs: Inputs, query: Awaited<PageSearchParams> = {}, withCalendar = true,
) {
  const { books, state, history, currentDay } = inputs;
  const { scoped, valuationMembers, historyDays } = history;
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
      bookId: id, automaticValues: automaticBookValues(id, valuationMembers, scoped, currentDay, records, historyDays),
    })),
    ratesByDay: bookRatesByDay(scoped),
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
export async function readPortfolio(
  services: AppServices, session: OwnerSession, entry: Entry | "both", query?: Awaited<PageSearchParams>,
) {
  const [common, refresh, profitColorScheme] = await Promise.all([
    readCommon(services), readAssetRefreshState(services), readProfitColorScheme(),
  ]);
  const { currentDay, stored, sources, manualRecords, state } = common;
  const inputs = entry === "assets" ? undefined : {
    ...common,
    history: await portfolioHistory(services, session, common, entry === "both" ? "both" : "initial"),
  };
  const recent = entry === "overview" && !query?.range && !query?.day;
  const calendar = entry === "both" || query?.view === "records";
  return {
    currentDay, sources, manualRecords, profitColorScheme, revision: inputs?.history.revision ?? revision(common),
    registration: assetRefreshRegistration(refresh, stored),
    members: state.members,
    bookHistory: Object.fromEntries(sources.filter(source => source.kind === "manual").map(source =>
      [source.id, manualSourceBookAssetHistory({ state, source, currentDay })])),
    overview: inputs && entry !== "performance" ? await overviewData(services, inputs, recent) : undefined,
    performance: inputs && entry !== "overview" ? await performanceData(services, inputs, query, calendar) : undefined,
  };
}

export async function readRelatedViews(
  services: AppServices, session: OwnerSession, view: "overview" | "performance" | "both" | "details",
  { before, calendar }: { before?: string; calendar: boolean },
) {
  // 版本按首屏入口核对。收益分析与明细分批传输，两次都必须与总览使用相同的输入。
  const common = await readCommon(services);
  const history = await portfolioHistory(services, session, common, view);
  const inputs = { ...common, history };
  return {
    revision: history.revision,
    earlier: before && view === "details" ? snapshotHistory(
      history.projected?.filter(row => row.day < before) ?? projectTotalAssetTrendObservations(
        history.scoped.filter(({ observation }) => observation.day < before), history.imported,
      ),
    ).rows : undefined,
    calendar: view === "details" || (calendar && view === "overview") ? calendarBalances(inputs) : undefined,
    overview: view === "overview" || view === "both" ? await overviewData(services, inputs) : undefined,
    performance: view === "performance" || view === "both"
      ? await performanceData(services, inputs, {}, view === "both") : undefined,
  };
}

export type PortfolioData = Awaited<ReturnType<typeof readPortfolio>>;
export type RelatedViews = Awaited<ReturnType<typeof readRelatedViews>>;
