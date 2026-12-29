import type { WorkbenchSource } from "@/domain/asset-sources";
import { prepareInvestmentBook } from "@/domain/investment-books";
import { indexInvestmentBook, type InvestmentIndex } from "@/domain/investment-periods";
import type { PortfolioData } from "@/server/portfolio";

// 账本准备结果属于这一份工作台数据。切换页面只复用只读索引，行情变化后等到查看收益时再计算。
export function prepareBookIndexes(
  { ledgers, state }: Pick<NonNullable<PortfolioData["performance"]>, "ledgers" | "state">,
  { currentDay, sources, manualRecords }: Pick<PortfolioData, "currentDay" | "sources" | "manualRecords">,
) {
  function prepare(ledger: typeof ledgers[number]) {
    const entry = prepareInvestmentBook({ ...ledger, state, currentDay, sources, manualRecords });
    let previous: { amount: string | null; index: InvestmentIndex } | undefined;
    return (liveSources: WorkbenchSource[]) => {
      const { amount, historyComparison } = entry.resolve(liveSources);
      if (previous?.amount === amount) return previous.index;
      const index = indexInvestmentBook({ ...entry.analyze(amount), historyComparison }, state.unassignedLegacyIds.length > 0);
      previous = { amount, index };
      return index;
    };
  }
  let prepared: ReturnType<typeof prepare>[] | undefined;
  let history: InvestmentIndex[] | undefined;
  let last: InvestmentIndex[] | undefined;
  const cache = new WeakMap<WorkbenchSource[], InvestmentIndex[]>();
  return (liveSources: WorkbenchSource[]) => {
    let indexes = cache.get(liveSources);
    if (!indexes) {
      prepared ??= ledgers.map(prepare);
      const next = prepared.map(read => read(liveSources));
      indexes = last && next.every((index, i) => index === last?.[i]) ? last : next;
      last = indexes;
      cache.set(liveSources, indexes);
    }
    // 首次进入收益时可能已经有行情。这里只复用今天以前的区间。
    history ??= indexes;
    return { allIndexes: indexes, historicalIndexes: history };
  };
}
