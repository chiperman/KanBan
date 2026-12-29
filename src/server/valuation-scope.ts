import { activeBookRecords, investmentBook, type BookSource, type InvestmentBookState } from "@/domain/investment-books";
import { isEvmWatchSourceKind } from "@/domain/asset-source-kinds";
import { holdingMakesTotalIncomplete, sourceValuationInputs } from "@/domain/valuation";
import { decimalAdd, decimalMultiply, decimalSubtract } from "@/domain/decimal";
import { manualDailySource, shanghaiDay, sourceSnapshot } from "@/domain/daily-asset-snapshots";
import { evmAssetAmount, evmAssetFilter, isEvmManagedAssetKey, type EvmPreferences } from "@/domain/evm-token-preferences";
import { indexManualRecords } from "@/domain/manual-asset-records";
import { isBookMemberOnDay, type BookMember } from "@/domain/source-investment-book";
import { offsetDay } from "@/domain/calendar-day";
import { isIsoInstant } from "@/shared/guards";
import type { ScopeChange } from "@/domain/valuation-scope";
import type { InvestmentBookFacts } from "./investment-books";

function openingDay(state: InvestmentBookState, member: BookMember) {
  return activeBookRecords(state, member.bookId).find(row => row.kind === "opening")?.day;
}

// 只保存补价所需的数量和已知小计。刷新后的关注范围、持仓数量和其他资产涨跌均不能替代边界。
function pendingWalletPrices(source: BookSource | undefined, day: string, assetKey?: string) {
  if (!source || !isEvmWatchSourceKind(source.kind) || shanghaiDay(source.snapshot.syncedAt) !== day) return;
  const { holdings, gap, unvaluedCount } = sourceValuationInputs(source, []);
  const missing = holdings.filter(holdingMakesTotalIncomplete);
  if (!assetKey && (gap || unvaluedCount !== missing.length)) return;
  const positions: { assetKey: string; quantity: string }[] = [];
  for (const holding of missing) {
    if (assetKey && holding.sourceAsset !== assetKey) continue;
    if (!holding.sourceAsset || !isEvmManagedAssetKey(holding.sourceAsset)) return;
    positions.push({ assetKey: holding.sourceAsset, quantity: holding.quantity });
  }
  if (assetKey && !positions.length) return;
  const valued = assetKey ? "0" : decimalAdd(...holdings.flatMap(row =>
    row.valuation.status === "valued" && row.marketValue !== null ? [row.marketValue] : []));
  return { valued, positions };
}

function fillWalletPrices(prices: NonNullable<ScopeChange["pendingPrices"]>, source: BookSource, day: string) {
  prices.positions = prices.positions.filter(({ assetKey, quantity }) => {
    const holding = source.snapshot.holdings.find(row => row.sourceAsset === assetKey);
    if (holding?.valuation.status !== "valued" || holding.currentPrice?.currency !== "USD" ||
        !isIsoInstant(holding.valuation.pricedAt) || shanghaiDay(holding.valuation.pricedAt) !== day) return true;
    prices.valued = decimalAdd(prices.valued, decimalMultiply(quantity, holding.currentPrice.amount));
    return false;
  });
  return prices.positions.length ? null : prices.valued;
}

export function changeWalletScope(state: InvestmentBookState, source: BookSource,
  preferences: EvmPreferences, keys: string[], day: string) {
  const member = state.members.find(row => row.sourceId === source.id);
  if (!member?.confirmed || !isBookMemberOnDay(member, day)) return;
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
    const value = after(assetKey) ? null : evmAssetAmount(source, assetKey);
    const pendingPrices = !after(assetKey) && value === null ? pendingWalletPrices(source, day, assetKey) : undefined;
    changes.push({ bookId: member.bookId, sourceId: source.id, assetKey, day,
      reason: after(assetKey) ? "follow" : "unfollow", ...(pendingPrices && { pendingPrices }),
      amount: value === null ? null : decimalSubtract("0", value) });
  }
}

function boundaryValue(facts: InvestmentBookFacts, member: BookMember, day: string, source?: BookSource) {
  const { currency } = investmentBook(member.bookId);
  const observation = facts.listDailyAssetTrendObservationsSync(day)[0];
  const row = observation?.sources.find(item => item.sourceId === member.sourceId);
  if (source?.kind === "manual") {
    const record = indexManualRecords(facts.listManualAssetRecordsSync()).get(member.sourceId)?.(day);
    return record ? manualDailySource(source, record, observation?.exchangeRates, row).total[currency] : null;
  } else if (source && shanghaiDay(source.snapshot.syncedAt) === day) {
    const snapshot = sourceSnapshot(source, day, observation?.exchangeRates ?? source.snapshot.exchangeRates ?? []);
    return snapshot.complete ? snapshot.total[currency] : null;
  }
  return row?.complete && (!row.status || row.status === "complete") ? row.total[currency] : null;
}

function joinChange(facts: InvestmentBookFacts, member: BookMember, day: string, source?: BookSource): ScopeChange {
  const amount = boundaryValue(facts, member, day, source);
  const pendingPrices = amount === null ? pendingWalletPrices(source, day) : undefined;
  return { bookId: member.bookId, sourceId: member.sourceId, reason: "join", day, amount,
    ...(pendingPrices && { pendingPrices }) };
}

// 当天退出取实时余额，回溯退出取前日收盘。缺价时保留取证日期，补价和手工更正沿用同一规则。
function exitAmount(changes: ScopeChange[], member: BookMember, day: string, valuationDay: string, value: string | null) {
  if (value === null) return null;
  // 退出日整日排除，只有实时余额已反映退出日的盘中切换。
  const sameDay = valuationDay === day ? changes.filter(row => row.reason !== "removed" &&
    row.reason !== "exit" && row.sourceId === member.sourceId && row.day === day) : [];
  if (sameDay.some(row => row.amount === null)) return null;
  return decimalSubtract(decimalAdd("0", ...sameDay.map(row => row.amount!)), value);
}

export function changeMemberScope(state: InvestmentBookState, facts: InvestmentBookFacts, member: BookMember,
  previous: BookMember | undefined, source: BookSource | undefined, today: string) {
  const { bookId, sourceId, fromDay, toDay } = member;
  const opening = openingDay(state, member);
  if (previous?.confirmed && previous.fromDay === fromDay && previous.toDay === toDay) return;
  const entering = !previous?.confirmed || previous.fromDay !== fromDay ||
    (previous.toDay !== null && previous.toDay === previous.fromDay);
  const changes = state.scopeChanges = (state.scopeChanges ?? []).filter(row =>
    row.reason === "removed" || row.sourceId !== sourceId ||
    (row.reason !== "exit" && (row.reason !== "join" || !entering)));
  // 先登记来源也要保留纳入当时的证据，之后再由期初日期确定是否计入。
  if (entering && fromDay && (!opening || fromDay > opening) && fromDay !== toDay) {
    changes.push(joinChange(facts, member, fromDay, source));
  }
  if (!toDay || (opening && toDay < opening)) return;
  if (toDay === fromDay) {
    state.scopeChanges = changes.filter(row => row.reason !== "join" || row.sourceId !== sourceId);
    return;
  }
  const valuationDay = toDay === today ? today : offsetDay(toDay, -1);
  const value = boundaryValue(facts, member, valuationDay, source);
  const amount = exitAmount(changes, member, toDay, valuationDay, value);
  const pendingPrices = amount === null ? pendingWalletPrices(source, valuationDay) : undefined;
  changes.push({ bookId, sourceId, reason: "exit", day: toDay, valuationDay, amount,
    ...(pendingPrices && { pendingPrices }) });
}

export function reconcileOpeningScope(state: InvestmentBookState, facts: InvestmentBookFacts, bookId: BookMember["bookId"]) {
  const opening = activeBookRecords(state, bookId).find(row => row.kind === "opening")?.day;
  if (!opening) return;
  const changes = state.scopeChanges = (state.scopeChanges ?? []).filter(row =>
    row.reason !== "join" || row.bookId !== bookId || row.day > opening);
  let sources: BookSource[] | undefined;
  // 期初更正到更早日期后，原有成员可能首次需要计入纳入调整。只取边界日证据。
  for (const member of state.members) {
    const { sourceId, fromDay } = member;
    if (!member.confirmed || member.bookId !== bookId || !fromDay || fromDay <= opening ||
        fromDay === member.toDay || changes.some(row => row.reason === "join" && row.sourceId === sourceId)) continue;
    sources ??= facts.listSourcesSync();
    changes.push(joinChange(facts, member, fromDay, sources.find(row => row.id === sourceId)));
  }
}

export function resolveScopeValues(state: InvestmentBookState, facts: InvestmentBookFacts, source: BookSource) {
  const member = state.members.find(m => m.sourceId === source.id);
  if (!member) return false;
  const changes = state.scopeChanges ?? [];
  const day = shanghaiDay(source.snapshot.syncedAt);
  let changed = false;
  for (const row of changes) {
    if (row.reason === "removed" || row.sourceId !== source.id ||
        (row.amount !== null && source.kind !== "manual")) continue;
    const boundaryDay = row.reason === "exit" ? row.valuationDay ?? row.day : row.day;
    if (source.kind !== "manual" && row.reason !== "follow" && day !== boundaryDay) continue;
    const previous = row.amount;
    const pending = row.pendingPrices;
    const remaining = pending?.positions.length;
    const filled = pending ? fillWalletPrices(pending, source, day) : null;
    if (remaining !== pending?.positions.length) changed = true;
    if (row.reason === "follow" && evmAssetFilter(source)(row.assetKey) && day >= row.day &&
        (!member.toDay || day <= member.toDay)) {
      row.amount = evmAssetAmount(source, row.assetKey);
    } else if (row.reason === "unfollow") {
      if (filled !== null) row.amount = decimalSubtract("0", filled);
    } else if (row.reason === "join" || row.reason === "exit") {
      const value = pending ? filled : boundaryValue(facts, member, boundaryDay, source);
      row.amount = row.reason === "join" ? value : exitAmount(changes, member, row.day, boundaryDay, value);
    }
    if (row.amount !== null) delete row.pendingPrices;
    if (previous !== row.amount) changed = true;
  }
  return changed;
}

export function removeScopeSource(state: InvestmentBookState, facts: InvestmentBookFacts,
  sourceId: string, source?: BookSource) {
  const member = state.members.find(row => row.sourceId === sourceId);
  const day = shanghaiDay(new Date());
  const changes = state.scopeChanges ?? [];
  const opening = member && openingDay(state, member);
  // 删除账户后仅留账本级金额，不能保留来源标识或合约地址。
  state.scopeChanges = changes.flatMap((row): typeof changes => {
    if (row.reason === "removed" || row.sourceId !== sourceId) return [row];
    if (!opening || row.day < opening || (row.reason === "join" && row.day === opening)) return [];
    if (!source || !member?.confirmed || (row.reason !== "exit" && !isBookMemberOnDay(member, row.day))) return [];
    return [{ reason: "removed", day: row.day, bookId: row.bookId, amount: row.amount }];
  });
  if (!source || !member?.confirmed || !isBookMemberOnDay(member, day)) return;
  if (!opening) return;
  const erasedFrom = member.fromDay && member.fromDay > opening ? member.fromDay : opening;
  const amount = boundaryValue(facts, member, day, source) ??
    boundaryValue(facts, member, shanghaiDay(source.snapshot.syncedAt), source);
  state.scopeChanges.push({ bookId: member.bookId, reason: "removed", day, ...(erasedFrom < day && { erasedFrom }),
    amount: amount === null ? null : decimalSubtract("0", amount) });
}
