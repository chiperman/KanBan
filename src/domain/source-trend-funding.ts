import { bookHistoryPrefix, type InvestmentBookState } from "./investment-books";
import type { SourceInvestmentHistory } from "./source-investment-history";
import type { SourceInvestmentRecord } from "./source-investment-records";

export type SourceTrendFunding = {
  day: string;
  kind: "deposit" | "withdrawal";
  amount: string;
  currency: string;
};

export function sourceTrendFunding(
  sourceId: string,
  state: Pick<InvestmentBookState, "imports" | "records"> | undefined,
  history: SourceInvestmentHistory | null | undefined,
  sourceRecords: readonly SourceInvestmentRecord[],
): SourceTrendFunding[] {
  const originals = sourceRecords.filter(row => row.sourceId === sourceId);
  const imported = history?.sourceId === sourceId ? history : undefined;
  const funding: SourceTrendFunding[] = [];
  function add({ day, kind, amount, currency }: Pick<SourceInvestmentRecord, "day" | "kind" | "amount"> & { currency: string }) {
    if (kind === "deposit" || kind === "withdrawal") funding.push({ day, kind, amount, currency });
  }
  if (!state) {
    if (imported) for (const row of imported.records) add({ ...row, currency: imported.currency });
    for (const row of originals) add(row);
  } else {
    // 账本建立后，同一原件只采用账本的生效版本。归属沿更正链继承，不从日期、金额或成员推断。
    const sourceRecordIds = new Set(originals.map(row => row.id));
    const prefixes = state.imports.filter(row => row.sourceId === sourceId).map(row => `${bookHistoryPrefix(row)}:`);
    const successors = new Map(state.records.flatMap(row => row.replacesId ? [[row.replacesId, row] as const] : []));
    for (const row of state.records) {
      if (row.replacesId || (row.kind !== "deposit" && row.kind !== "withdrawal")) continue;
      // 旧手工原件与迁移记录都保留 sourceId。恢复后证据不一致时不归到任何账户。
      const belongs = (row.origin === "import" && prefixes.some(prefix => row.originKey.startsWith(prefix))) ||
        (row.origin === "manual" && row.originKey === `source-record:${row.id}` &&
          sourceRecordIds.has(row.id) && "sourceId" in row && row.sourceId === sourceId);
      if (!belongs) continue;
      let effective = row;
      while (successors.has(effective.id)) effective = successors.get(effective.id)!;
      // 纳入关联不单独证明是账户资金。若生效更正明确关联到别的账户，不能沿原件归属展示。
      if (!effective.voidedAt && (effective.joinSourceId == null || effective.joinSourceId === sourceId)) add(effective);
    }
  }
  return funding.sort((a, b) => a.day.localeCompare(b.day));
}
