import { assetSourceKindMetadata } from "./asset-source-kinds";
import { assetSourceDisplayName } from "./asset-source-display-name";
import { decimalAdd, decimalCompare } from "./decimal";
import type { bookBalanceSnapshots } from "./investment-books";
import type { InvestmentIndex } from "./investment-periods";
import { indexManualRecords, type ManualAssetRecord } from "./manual-asset-records";
import { isBookMemberOnDay } from "./source-investment-book";
import type { WorkbenchSource } from "./asset-sources";

export function prepareBookBalances(
  snapshots: ReturnType<typeof bookBalanceSnapshots>, sources: WorkbenchSource[], records: ManualAssetRecord[],
) {
  const bySource = new Map(sources.map(source => [source.id, source]));
  const manual = indexManualRecords(records);
  return ({ ledger, points }: InvestmentIndex, day: string, visible: boolean) => {
    const { book } = ledger;
    const total = points.get(day)?.total ?? null;
    const active = snapshots.members.filter(member => member.bookId === book.id && isBookMemberOnDay(member, day));
    const snapshot = new Map(snapshots.days[day]?.map(row => [row.sourceId, row]));
    const rows = active.filter(member => member.confirmed).map(({ sourceId }) => {
      const source = bySource.get(sourceId);
      const row = snapshot.get(sourceId);
      const record = manual.get(sourceId)?.(day);
      // 手工账本在有估值的日期可包含前一笔有效余额。没有估值时只列当天记录。
      const balance = record?.currency === book.currency && (total !== null || record.day === day) ? record : undefined;
      const amount = book.automatic ? row?.amount ?? null : balance?.amount ?? null;
      // 平台原始名称可能包含 UID、钱包地址或账户尾号。隐藏时只用内置平台名称。
      const label = visible
        ? source ? assetSourceDisplayName({ ...source, label: row?.label || source.label }) : row?.label || "历史账户"
        : assetSourceKindMetadata(source?.kind ?? "")?.title ?? "账户";
      return {
        id: sourceId, source, currency: book.currency, label, amount,
        incomplete: book.automatic ? row?.amount === null : !!record && record.currency !== book.currency,
        carried: amount !== null && record && record.day !== day ? record.day : undefined,
      };
    });
    // 金额排序前按成员顺序区分同名账户，避开已有的自定义名称。
    const names = new Set(rows.map(row => row.label));
    const counts = new Map<string, number>();
    for (const row of rows) {
      const label = row.label;
      let ordinal = (counts.get(label) ?? 0) + 1;
      if (ordinal > 1) {
        while (names.has(label + " " + ordinal)) ordinal++;
        row.label = label + " " + ordinal;
      }
      counts.set(label, ordinal);
    }
    const available = rows.filter((row): row is typeof row & { amount: string } => row.amount !== null);
    const incomplete = available.length !== active.length;
    const mismatch = !incomplete && total !== null && available.length > 0 &&
      decimalCompare(decimalAdd(...available.map(row => row.amount)), total) !== 0;
    const notice = active.some(member => !member.confirmed) ? "账户范围待核对"
      : !rows.length ? "暂无账户明细"
      : mismatch ? "账户合计与账本估值不一致"
      : incomplete ? "账户余额不完整" : null;
    return { total, rows, notice, reconciled: !notice && total !== null ? available : null };
  };
}

export type ReadBookBalances = ReturnType<typeof prepareBookBalances>;
