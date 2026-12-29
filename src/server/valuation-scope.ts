import { activeBookRecords, investmentBook, type BookSource, type InvestmentBookState } from "@/domain/investment-books";
import { decimalAdd, decimalSubtract } from "@/domain/decimal";
import { manualDailySource, shanghaiDay, sourceSnapshot } from "@/domain/daily-asset-snapshots";
import { evmAssetFilter, type EvmPreferences } from "@/domain/evm-token-preferences";
import { indexManualRecords } from "@/domain/manual-asset-records";
import { isBookMemberOnDay, type BookMember } from "@/domain/source-investment-book";
import { offsetDay } from "@/domain/investment-periods";
import type { InvestmentBookFacts } from "./investment-books";

function openingDay(state: InvestmentBookState, member: BookMember) {
  return activeBookRecords(state, member.bookId).find(row => row.kind === "opening")?.day;
}

function walletAmount(source: BookSource, key: string) {
  const rows = source.snapshot.holdings.filter(row => row.sourceAsset === key);
  if (rows.some(row => row.valuation.status !== "valued" || row.marketValue === null) ||
      source.snapshot.unrecognizedEvmTokens?.some(row => row.sourceAsset === key)) return null;
  return decimalAdd("0", ...rows.map(row => row.marketValue!));
}

export function changeWalletScope(state: InvestmentBookState, source: BookSource,
  preferences: EvmPreferences, keys: string[], day: string) {
  const member = state.members.find(row => row.sourceId === source.id);
  if (!member?.confirmed || !isBookMemberOnDay(member, day) || !openingDay(state, member)) return;
  const before = evmAssetFilter(source);
  const after = evmAssetFilter(preferences);
  const changes = state.scopeChanges ??= [];
  for (const assetKey of new Set(keys)) {
    if (before(assetKey) === after(assetKey)) continue;
    const pending = changes.findIndex(row => row.reason === "follow" && row.assetKey === assetKey &&
      row.sourceId === source.id && row.amount === null);
    // 从未拿到过报价的关注项没有进入过可计算估值。
    if (pending >= 0 && !after(assetKey)) {
      changes.splice(pending, 1);
      continue;
    }
    // 取消关注后行情不再更新。重新关注须等新报价，不能复用退出时的缓存。
    const value = after(assetKey) ? null : walletAmount(source, assetKey);
    changes.push({ bookId: member.bookId, sourceId: source.id, assetKey, day,
      reason: after(assetKey) ? "follow" : "unfollow",
      amount: value === null ? null : decimalSubtract("0", value) });
  }
}

function boundaryValue(facts: InvestmentBookFacts, member: BookMember, day: string, source?: BookSource) {
  const { currency } = investmentBook(member.bookId);
  const observation = facts.listDailyAssetTrendObservationsSync(day)[0];
  const row = observation?.sources.find(item => item.sourceId === member.sourceId);
  if (source?.kind === "manual") {
    const record = indexManualRecords(facts.listManualAssetRecordsSync()).get(member.sourceId)?.(day);
    if (record) return manualDailySource(source, record, observation?.exchangeRates, row).total[currency];
  } else if (source && shanghaiDay(source.snapshot.syncedAt) === day) {
    const snapshot = sourceSnapshot(source, day, observation?.exchangeRates ?? source.snapshot.exchangeRates ?? []);
    if (snapshot.complete) return snapshot.total[currency];
  }
  return row?.complete && (!row.status || row.status === "complete") ? row.total[currency] : null;
}

/** 回溯改日期时按新边界重新取证，退出日不再持有，故取前一日收盘。 */
export function changeMemberScope(state: InvestmentBookState, facts: InvestmentBookFacts, member: BookMember,
  previous: BookMember | undefined, source: BookSource | undefined, today: string) {
  const { bookId, sourceId, fromDay, toDay } = member;
  const opening = openingDay(state, member);
  const changes = state.scopeChanges ??= [];
  const join = changes.find(row => row.reason === "join" && row.sourceId === sourceId);
  const entering = !previous?.confirmed || previous.fromDay !== fromDay;
  state.scopeChanges = changes.filter(row => row.reason === "removed" || row.sourceId !== sourceId ||
    (row.reason !== "exit" && (row.reason !== "join" || !entering)));
  if (!opening) return;
  if (entering && fromDay && fromDay >= opening && fromDay !== toDay) {
    state.scopeChanges.push({ bookId, sourceId, reason: "join", day: fromDay,
      amount: boundaryValue(facts, member, fromDay, source) });
  }
  if (!toDay || toDay < opening) return;
  if (toDay === fromDay && entering) return;
  if (toDay === fromDay && join?.amount === null) {
    state.scopeChanges = state.scopeChanges.filter(row => row !== join);
    return;
  }
  // 当天实时退出取退出时的余额，历史退出不借今天的金额补过去。
  const lastDay = offsetDay(toDay, -1);
  const value = (toDay === today ? boundaryValue(facts, member, today, source) : null)
    ?? boundaryValue(facts, member, lastDay, source);
  // 退出日从组合中整日排除，盘中已发生的切换仍要从退出市值中扣掉。
  const sameDay = state.scopeChanges.filter(row => row.reason !== "removed" &&
    row.sourceId === sourceId && row.day === toDay);
  const amount = value === null || sameDay.some(row => row.amount === null) ? null :
    decimalSubtract(decimalAdd("0", ...sameDay.map(row => row.amount!)), value);
  state.scopeChanges.push({ bookId, sourceId, reason: "exit", day: toDay, amount });
}

export function resolveScopeValues(state: InvestmentBookState, facts: InvestmentBookFacts, source: BookSource) {
  let changed = false;
  for (const row of state.scopeChanges ?? []) {
    if (row.reason === "removed" || row.sourceId !== source.id || row.amount !== null) continue;
    const member = state.members.find(m => m.sourceId === source.id);
    if (!member) continue;
    if (row.reason === "follow" && evmAssetFilter(source)(row.assetKey)) {
      row.amount = walletAmount(source, row.assetKey);
    } else if (row.reason === "join") {
      row.amount = boundaryValue(facts, member, row.day, source);
    } else if (row.reason === "exit") {
      const amount = boundaryValue(facts, member, offsetDay(row.day, -1), source);
      if (amount !== null) row.amount = decimalSubtract("0", amount);
    }
    if (row.amount !== null) changed = true;
  }
  return changed;
}

export function removeScopeSource(state: InvestmentBookState, facts: InvestmentBookFacts,
  sourceId: string, source?: BookSource) {
  const member = state.members.find(row => row.sourceId === sourceId);
  const day = shanghaiDay(new Date());
  const changes = state.scopeChanges ?? [];
  // 删除账户后仅留账本级金额，不能保留来源标识或合约地址。
  state.scopeChanges = changes.flatMap((row): typeof changes => {
    if (row.reason === "removed" || row.sourceId !== sourceId) return [row];
    if (!source || !member?.confirmed || (row.reason !== "exit" && !isBookMemberOnDay(member, row.day))) return [];
    return [{ reason: "removed", day: row.day, bookId: row.bookId, amount: row.amount }];
  });
  if (!source || !member?.confirmed || !isBookMemberOnDay(member, day)) return;
  const opening = openingDay(state, member);
  if (!opening) return;
  const erasedFrom = member.fromDay && member.fromDay > opening ? member.fromDay : opening;
  const amount = boundaryValue(facts, member, day, source) ??
    boundaryValue(facts, member, shanghaiDay(source.snapshot.syncedAt), source);
  state.scopeChanges.push({ bookId: member.bookId, reason: "removed", day, ...(erasedFrom < day && { erasedFrom }),
    amount: amount === null ? null : decimalSubtract("0", amount) });
}
