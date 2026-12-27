import type { WorkbenchSource } from "@/domain/asset-sources";
import { prepareInvestmentBook } from "@/domain/investment-books";
import { indexInvestmentBook, type InvestmentIndex } from "@/domain/investment-periods";
import type { PortfolioData } from "@/server/portfolio";

// 账本准备结果属于这一份工作台数据。切换页面只复用只读索引，行情变化后等到查看收益时再计算。
export function prepareBookIndexes(
  { ledgers, state }: Pick<NonNullable<PortfolioData["performance"]>, "ledgers" | "state">,
  { currentDay, sources, manualRecords }: Pick<PortfolioData, "currentDay" | "sources" | "manualRecords">,
) {
  let prepared: ReturnType<typeof prepareInvestmentBook>[] | undefined;
  const cache = new WeakMap<WorkbenchSource[], InvestmentIndex[]>();
  return (liveSources: WorkbenchSource[]) => {
    const previous = cache.get(liveSources);
    if (previous) return previous;
    prepared ??= ledgers.map(ledger => prepareInvestmentBook({
      ...ledger, state, currentDay, sources, manualRecords,
    }));
    const indexes = prepared.map(entry => {
      const { amount, historyComparison } = entry.resolve(liveSources);
      return indexInvestmentBook({ ...entry.analyze(amount), historyComparison }, state.unassignedLegacyIds.length > 0);
    });
    cache.set(liveSources, indexes);
    return indexes;
  };
}
