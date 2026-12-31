import type { PortfolioData } from "@/server/portfolio";
import type { TzzbStatus } from "@/shared/tzzb-preview";
import { investmentBook, type BookRecord } from "@/domain/investment-books";
import { isBookMemberOnDay, type BookMember } from "@/domain/source-investment-book";
import { decimalAdd, decimalCompare, decimalSubtract } from "@/domain/decimal";
import { convertCurrencyAmount, reportingExchangeRatesForSources } from "@/domain/valuation";
import { localAccountAmount } from "@/domain/current-portfolio";
import { rangeDays } from "@/domain/investment-performance-trend";

export function fundingCandidates(records: BookRecord[], bookId: string, day: string, amount: string | null) {
  if (amount === null || records.some(row => !row.voidedAt && row.bookId === bookId && row.kind === "opening" && row.day === day)) return [];
  return records.filter(row => row.bookId === bookId && row.day === day && row.kind === "deposit" &&
    row.origin === "manual" && !row.voidedAt && row.joinSourceId === undefined && decimalCompare(row.amount, amount) === 0);
}

// 本机子账户只在已解锁的收益页合成。保留服务端原始数据和整账金额的优先级。
export function withLocalBooks(data: PortfolioData, status: TzzbStatus | null) {
  const base = data.performance;
  const accounts = status?.assets?.accounts;
  if (!base || !accounts?.some(row => row.ranges?.length)) return base;
  const today = data.currentDay;
  const { ratesByDay } = base;
  const rates = reportingExchangeRatesForSources(data.sources);
  const members = [...base.state.members];
  const scopeChanges = [...(base.state.scopeChanges ?? [])];
  const days = { ...base.snapshots?.days };
  const ledgers = base.ledgers.map(ledger => {
    const { bookId } = ledger;
    const book = investmentBook(bookId);
    const records = base.state.records.filter(row => row.bookId === bookId && !row.voidedAt);
    const overrides = new Set(records.filter(row => row.kind === "valuation" && row.origin !== "provider" &&
      row.valuationSource !== "automatic").map(row => row.day));
    const added = new Map<string, (string | null)[]>();
    for (const [index, account] of accounts.entries()) {
      const sourceId = "tzzb:" + account.key;
      for (const interval of account.ranges ?? []) {
        if (interval.bookId !== bookId) continue;
        const { fromDay, toDay, values, initial } = interval;
        const member: BookMember = { sourceId, bookId, fromDay, toDay, confirmed: true, categoryStart: true, ...(toDay && { categoryEnd: true }) };
        members.push(member);
        function convert(day: string, current = false, entry = false) {
          const value = current && day === today
            ? status?.paused || status?.issue || status?.assets?.issue ? null : localAccountAmount(account, day)
            : entry ? initial : values[day];
          if (!value) return null;
          return convertCurrencyAmount(value.amount, value.currency, book.currency,
            [...(ratesByDay[day] ?? []), ...(day === today ? rates : [])]);
        }
        const entry = overrides.has(fromDay) ? null : convert(fromDay, false, true);
        const choice = interval.funding;
        const candidates = fundingCandidates(records, bookId, fromDay, entry);
        const reviewed = choice && candidates.length === choice.candidates.length &&
          candidates.every(row => choice.candidates.includes(row.id));
        scopeChanges.push({ sourceId, bookId, reason: "join", day: fromDay, amount: entry,
          ...(reviewed && { localFunding: choice.linked === null ? "independent" as const : "linked" as const }) });
        if (toDay) {
          const amount = overrides.has(toDay) ? null : convert(toDay);
          scopeChanges.push({ sourceId, bookId, reason: "exit", day: toDay, valuationDay: toDay,
            amount: amount === null ? null : decimalSubtract("0", amount) });
        }
        for (const day of rangeDays("all", toDay ?? today, fromDay)) {
          if (!isBookMemberOnDay(member, day)) continue;
          const amount = convert(day, true);
          const rows = added.get(day) ?? [];
          rows.push(amount);
          added.set(day, rows);
          if (base.snapshots) days[day] = [...(days[day] ?? []), { sourceId, amount,
            label: account.name || account.kind + " " + (index + 1) }];
        }
      }
    }
    if (!added.size) return ledger;
    const regular = base.state.members.filter(row => row.bookId === bookId);
    const totals = new Map(ledger.automaticValues.map(row => [row.day, row]));
    for (const [day, amounts] of added) {
      if (regular.some(row => isBookMemberOnDay(row, day))) {
        amounts.push(totals.get(day)?.amount ?? null);
      } else if (book.automatic && overrides.has(day)) {
        // 只有本机估值时，服务端无法验证切回自动金额。作废整账记录后再采用本机合计。
        totals.set(day, { day, amount: null });
        continue;
      }
      totals.set(day, { day, amount: amounts.every(value => value !== null) ? decimalAdd(...amounts) : null });
    }
    return { bookId, automaticValues: [...totals.values()].sort((a, b) => a.day.localeCompare(b.day)) };
  });
  return { ...base, ledgers, state: { ...base.state, members, scopeChanges },
    snapshots: base.snapshots && { members: [...base.snapshots.members, ...members.slice(base.state.members.length)], days } };
}
