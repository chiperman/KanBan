import type { DatabaseSync } from "node:sqlite";
import { analyzeInvestmentBook, automaticBookValues, INVESTMENT_BOOKS } from "@/domain/investment-books";
import { bookConversion } from "@/domain/investment-performance";
import { calendarPeriod, indexInvestmentBook, readInvestmentPeriod } from "@/domain/investment-periods";
import { projectTotalAssetTrendObservations, totalAssetTrendStatus } from "@/domain/total-asset-trend";
import { longbridgeReferenceRates } from "@/domain/valuation";
import { SqliteInvestmentBookStore } from "../persistence/sqlite-investment-book-store";
import type { SqliteDashboardReadModel } from "../persistence/sqlite-read-model";
import { bookRatesByDay, projectPortfolioHistory, portfolioSourceAt } from "../portfolio-inputs";
import { AssistantQueryError, type Selection } from "./context";

export function historicalAssets(
  db: DatabaseSync, read: SqliteDashboardReadModel, kind: "performance" | "trend",
  { scope, start, end, currency }: Selection, { currentDay, now }: { currentDay: string; now: Date },
) {
  // 本金属于整本账，历史总览也依赖各日保存的全量来源范围。
  if (scope.kind === "accounts") throw new AssistantQueryError("指定账户不支持历史总览或账本收益查询");
  if (kind === "trend" && scope.kind !== "all") throw new AssistantQueryError("历史总览仅支持全部账户");

  const inputs = historyInputs(db, read, currentDay, now);
  if (kind === "trend") {
    const points = projectTotalAssetTrendObservations(inputs.scoped, inputs.imported)
      .filter(row => row.day >= start && row.day <= end)
      .map(row => ({
        day: row.day,
        amount: totalAssetTrendStatus(row, currency) === "complete" ? row.total[currency] : null,
      }));
    const total = points.find(point => point.day === end)?.amount ?? null;
    const opening = points.find(point => point.day === start)?.amount ?? null;
    const issue = !points.length ? "empty" : total === null || opening === null ? "incomplete" : null;
    return { kind, total, opening, issue, points } as const;
  }

  return performanceReader(inputs, currency, scope.kind === "book" ? scope.id : undefined)(start, end);
}

export function historyInputs(db: DatabaseSync, read: SqliteDashboardReadModel, currentDay: string, now: Date) {
  const state = new SqliteInvestmentBookStore(db, read).preview();
  const sources = read.listSourcesSync().map(source => portfolioSourceAt(source, now));
  const manualRecords = read.listManualAssetRecordsSync();
  const common = { sources, currentDay, state, manualRecords, now };
  const observations = read.listDailyAssetTrendObservationsSync().filter(row => row.day <= currentDay);
  const history = projectPortfolioHistory(common, observations,
    read.listImportedSourceHistoryObservationsSync().filter(row => row.day <= currentDay));
  return { ...common, ...history };
}

// 同一只读快照中的日报与周报共用账本索引，修订历史不逐日重读全库。
export function performanceReader(
  common: ReturnType<typeof historyInputs>, currency: Selection["currency"], bookId?: string,
) {
  const { scoped, valuationMembers, historyDays, currentDay, state, sources } = common;
  const indexes = INVESTMENT_BOOKS.filter(book => !bookId || bookId === book.id).map(({ id }) => {
    const automaticValues = automaticBookValues(id, valuationMembers, scoped, currentDay, state.records, historyDays);
    const ledger = analyzeInvestmentBook({ ...common, bookId: id, automaticValues });
    return indexInvestmentBook(ledger, state.unassignedLegacyIds.length > 0);
  });
  const convert = bookConversion(currency, bookRatesByDay(scoped), currentDay, longbridgeReferenceRates(sources));
  return (start: string, end: string) => {
    const period = readInvestmentPeriod(indexes, calendarPeriod(start, end), currency, convert);
    const active = period.rows.filter(row => row.active);
    const issue = !active.length ? "empty" : period.missingFX ? "missing-rate" :
      active.find(row => row.issue)?.issue ?? null;
    // 工作台可回显单账原币。助手固定使用选择的币种，缺汇率时不得把原币金额标成目标币。
    return {
      kind: "performance", issue, total: period.missingFX ? null : period.total,
      profit: period.missingFX ? null : period.profit, returnRatio: period.returnRatio,
      net: period.missingFX ? null : period.net, scopeAdjustment: period.missingFX ? null : period.scope,
    } as const;
  };
}
