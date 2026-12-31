import { activeBookRecords, investmentBook, type BookMemberSource, type BookSource, type InvestmentBookState } from "@/domain/investment-books";
import { isEvmWatchSourceKind } from "@/domain/asset-source-kinds";
import { convertCurrencyAmount, historicalRecordTotals, holdingMakesTotalIncomplete, sourceValuationInputs } from "@/domain/valuation";
import { decimalAdd, decimalCompare, decimalMultiply, decimalSubtract } from "@/domain/decimal";
import { hasCurrentAssetBalance, shanghaiDay, sourceSnapshot } from "@/domain/daily-asset-snapshots";
import { evmAssetAmount, evmAssetFilter, isEvmManagedAssetKey, withEffectiveEvmSnapshot, withoutEvmQuote, type EvmPreferences } from "@/domain/evm-token-preferences";
import { indexManualRecords } from "@/domain/manual-asset-records";
import { isBookMemberOnDay, type BookMember } from "@/domain/source-investment-book";
import { offsetDay } from "@/domain/calendar-day";
import { isIsoInstant } from "@/shared/guards";
import { appliesToMember, resolveJoinFunding, type ScopeChange } from "@/domain/valuation-scope";
import type { AssetHolding } from "@/domain/assets";
import type { AssetSourceSummary } from "@/domain/asset-sources";
import type { InvestmentBookFacts } from "./investment-books";

function openingDay(state: InvestmentBookState, member: BookMember) {
  return activeBookRecords(state, member.bookId).find(row => row.kind === "opening")?.day;
}

function walletPrice(holding: AssetHolding | undefined, day: string) {
  if (holding?.valuation.status !== "valued" || holding.currentPrice?.currency !== "USD" ||
      !isIsoInstant(holding.valuation.pricedAt) || shanghaiDay(holding.valuation.pricedAt) !== day) return null;
  return holding.currentPrice.amount;
}

// 首次纳入和重新关注都要等有效首价，不能把旧报价写成今天的完整观测。
export function walletRefresh(previous: AssetSourceSummary | undefined, next: AssetSourceSummary) {
  if (!isEvmWatchSourceKind(next.kind) || next.sync.status !== "current") return next;
  const day = shanghaiDay(next.snapshot.syncedAt);
  const priced = new Set(previous?.snapshot.holdings.filter(row => row.valuation.status === "valued")
    .map(row => row.sourceAsset));
  const holdings = next.snapshot.holdings.map(row =>
    row.sourceAsset && !priced.has(row.sourceAsset) && isEvmManagedAssetKey(row.sourceAsset) &&
    row.valuation.status === "valued" && walletPrice(row, day) === null ? withoutEvmQuote(row) : row);
  return withEffectiveEvmSnapshot({ ...next, snapshot: { ...next.snapshot, holdings } });
}

// 只保存补价所需的数量和已知小计。刷新后的关注范围、持仓数量和其他资产涨跌均不能替代边界。
function pendingWalletPrices(source: BookSource | undefined, day: string, assetKey?: string) {
  if (!source || !isEvmWatchSourceKind(source.kind) || !hasCurrentAssetBalance(source, day)) return;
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
    const price = walletPrice(holding, day);
    if (price === null) return true;
    prices.valued = decimalAdd(prices.valued, decimalMultiply(quantity, price));
    return false;
  });
  return prices.positions.length ? null : prices.valued;
}

export function changeWalletScope(state: InvestmentBookState, source: BookSource,
  preferences: EvmPreferences, keys: string[], day: string) {
  const member = state.members.find(row => row.sourceId === source.id && isBookMemberOnDay(row, day));
  if (!member?.confirmed || !isBookMemberOnDay(member, day)) return;
  const before = evmAssetFilter(source);
  const after = evmAssetFilter(preferences);
  const changes = state.scopeChanges ??= [];
  const currency = investmentBook(member.bookId).currency;
  for (const assetKey of new Set(keys)) {
    if (before(assetKey) === after(assetKey)) continue;
    const pending = changes.findIndex(row => row.reason === "follow" && row.assetKey === assetKey &&
      row.sourceId === source.id && row.bookId === member.bookId && isBookMemberOnDay(member, row.day) && row.amount === null);
    // 从未拿到过报价的关注项没有进入过可计算估值。
    if (pending >= 0 && !after(assetKey)) {
      changes.splice(pending, 1);
      continue;
    }
    // 取消关注后行情不再更新。重新关注须等新报价，不能复用退出时的缓存。
    const usd = after(assetKey) ? null : evmAssetAmount(source, assetKey);
    const value = usd === null ? null : convertCurrencyAmount(usd, "USD", currency, source.snapshot.exchangeRates);
    const pendingPrices = !after(assetKey) && value === null ? pendingWalletPrices(source, day, assetKey) : undefined;
    changes.push({ bookId: member.bookId, sourceId: source.id, assetKey, day,
      reason: after(assetKey) ? "follow" : "unfollow", ...(pendingPrices && { pendingPrices }),
      amount: value === null ? null : decimalSubtract("0", value) });
  }
}

function manualValue(facts: InvestmentBookFacts, member: BookMember, day: string, exact = false) {
  const record = facts.manualRecord(member.sourceId, day) ??
    (exact ? undefined : indexManualRecords(facts.listManualAssetRecordsSync()).get(member.sourceId)?.(day));
  if (!record) return null;
  const { currency } = investmentBook(member.bookId);
  if (record.currency === currency) return record.amount;
  const observation = facts.listDailyAssetTrendObservationsSync(day)[0];
  const row = observation?.sources.find(item => item.sourceId === member.sourceId);
  return historicalRecordTotals(record, observation?.exchangeRates, row?.total)[currency];
}

function boundaryValue(facts: InvestmentBookFacts, member: BookMember, day: string, source?: BookSource) {
  if (source?.kind === "manual") return manualValue(facts, member, day);
  const { currency } = investmentBook(member.bookId);
  const observation = facts.listDailyAssetTrendObservationsSync(day)[0];
  const row = observation?.sources.find(item => item.sourceId === member.sourceId);
  if (source && shanghaiDay(source.snapshot.syncedAt) === day) {
    if (isEvmWatchSourceKind(source.kind) && !hasCurrentAssetBalance(source, day)) return null;
    const snapshot = sourceSnapshot(source, day, observation?.exchangeRates ?? source.snapshot.exchangeRates ?? []);
    return snapshot.complete ? snapshot.total[currency] : null;
  }
  return row?.complete && (!row.status || row.status === "complete") ? row.total[currency] : null;
}

function matchingExitDays(facts: InvestmentBookFacts, member: BookMember, day: string, amount: string | null) {
  if (amount === null) return [];
  return [offsetDay(day, -1), day].filter(candidate => {
    const value = manualValue(facts, member, candidate);
    return value !== null && decimalCompare(decimalSubtract("0", value), amount) === 0;
  });
}

// 纳入必须核对当日原件。前日同额余额可以展示，不能证明当日入金已计入。
function reconcileManualJoin(state: InvestmentBookState, facts: InvestmentBookFacts, member: BookMember,
  changes: ScopeChange[], opening: string | undefined) {
  const { fromDay, sourceId, bookId } = member;
  if (!fromDay) return false;
  const join = changes.find(row => row.reason === "join" && row.sourceId === sourceId && row.bookId === bookId && row.day === fromDay);
  if (!join && (!opening || fromDay <= opening)) return false;
  const amount = manualValue(facts, member, fromDay, true);
  if (!join) {
    changes.push({ reason: "join", sourceId, bookId, day: fromDay, amount });
    return true;
  }
  const previous = join.amount;
  let changed = previous !== amount;
  join.amount = amount;
  if (previous !== null && amount !== null && decimalCompare(previous, amount) === 0) return changed;
  for (const record of state.records) {
    if (!record.voidedAt && record.joinSourceId === sourceId && record.bookId === bookId && record.day === fromDay && !record.joinNeedsReview) {
      record.joinNeedsReview = true;
      changed = true;
    }
  }
  return changed;
}

// 读账和余额变动都按已确认的同一个成员范围核对两端。预览只修改本次读出的副本。
export function reconcileManualScope(state: InvestmentBookState, facts: InvestmentBookFacts, sources: BookMemberSource[]) {
  const changes = state.scopeChanges ?? [];
  const manual = new Set(sources.filter(source => source.kind === "manual").map(source => source.id));
  let changed = false;
  for (const member of state.members) {
    const { sourceId, bookId, fromDay, toDay } = member;
    if (!member.confirmed || !manual.has(sourceId) || (fromDay && fromDay === toDay)) continue;
    const opening = openingDay(state, member);
    if (reconcileManualJoin(state, facts, member, changes, opening)) changed = true;
    if (!toDay) continue;
    const exit = changes.find(row => row.reason === "exit" && row.sourceId === sourceId && row.bookId === bookId && row.day === toDay);
    if (!exit) {
      if (!opening || toDay < opening) continue;
      // 补录期初的时间不能区分实时退出和回溯退出。没有退出证据时只恢复范围。
      changes.push({ reason: "exit", sourceId, bookId, day: toDay, valuationDay: null, amount: null });
      changed = true;
      continue;
    }
    if (exit.reason !== "exit") continue;
    if (exit.requiresExactBalance) {
      // 旧推断标记表示估值日来自期初录入时间，派生的金额也不能再用来反证日期。
      delete exit.requiresExactBalance;
      exit.valuationDay = null;
      exit.amount = null;
      changed = true;
      continue;
    }
    if (exit.valuationDay === undefined) {
      const candidates = matchingExitDays(facts, member, exit.day, exit.amount);
      // 两日同额时保留已知金额，不在任一端变动后改认另一天。
      exit.valuationDay = candidates.length === 1 ? candidates[0] : null;
      changed = true;
    }
    if (exit.valuationDay === null) {
      if (exit.amount !== null && matchingExitDays(facts, member, exit.day, exit.amount).length !== 2) {
        exit.amount = null;
        changed = true;
      }
      continue;
    }
    const value = manualValue(facts, member, exit.valuationDay);
    const amount = value === null ? null : decimalSubtract("0", value);
    if (exit.amount !== amount) {
      exit.amount = amount;
      changed = true;
    }
  }
  if (changed) state.scopeChanges = changes;
  return changed;
}

function joinChange(facts: InvestmentBookFacts, member: BookMember, day: string, source?: BookSource): ScopeChange {
  const amount = source?.kind === "manual" ? manualValue(facts, member, day, true) : boundaryValue(facts, member, day, source);
  const pendingPrices = amount === null ? pendingWalletPrices(source, day) : undefined;
  return { bookId: member.bookId, sourceId: member.sourceId, reason: "join", day, amount,
    ...(pendingPrices && { pendingPrices }) };
}

// 当天退出取实时余额，回溯退出取前日收盘。缺价时保留取证日期，补价和手工更正沿用同一规则。
function exitAmount(changes: ScopeChange[], member: BookMember, day: string, valuationDay: string, value: string | null) {
  if (value === null) return null;
  // 退出日整日排除，只有实时余额已反映退出日的盘中切换。
  const sameDay = valuationDay === day ? changes.filter(row => row.reason !== "removed" &&
    row.reason !== "exit" && row.sourceId === member.sourceId && row.bookId === member.bookId && row.day === day) : [];
  if (sameDay.some(row => row.amount === null)) return null;
  return decimalSubtract(decimalAdd("0", ...sameDay.map(row => row.amount!)), value);
}

export function changeMemberScope(state: InvestmentBookState, facts: InvestmentBookFacts, member: BookMember,
  previous: BookMember | undefined, source: BookSource | undefined, today: string) {
  const { bookId, sourceId, fromDay, toDay } = member;
  if (previous?.confirmed && previous.fromDay === fromDay && previous.toDay === toDay) return;
  // 纳入和退出分别取证。只更正纳入日时，保留退出时的估值日、冻结数量或待定状态。
  const empty = toDay !== null && fromDay === toDay;
  const joinChanged = !previous?.confirmed || previous.fromDay !== fromDay ||
    (previous.toDay !== null && previous.toDay === previous.fromDay);
  const exitChanged = !previous?.confirmed || previous.toDay !== toDay;
  const changes = state.scopeChanges = (state.scopeChanges ?? []).filter(row => {
    if (!previous || row.reason === "removed" || row.sourceId !== sourceId || row.bookId !== bookId) return true;
    if (row.reason === "join") return row.day !== previous.fromDay || (!joinChanged && !empty);
    if (row.reason === "exit") return row.day !== previous.toDay || !exitChanged;
    return true;
  });
  if (joinChanged && fromDay && !empty) {
    const join = joinChange(facts, member, fromDay, source);
    const exit = changes.findIndex(row => row.reason === "exit" && row.sourceId === sourceId);
    changes.splice(exit < 0 ? changes.length : exit, 0, join);
  }
  if (!exitChanged || !toDay || empty) return;
  const valuationDay = toDay === today ? today : offsetDay(toDay, -1);
  const value = boundaryValue(facts, member, valuationDay, source);
  const amount = exitAmount(changes, member, toDay, valuationDay, value);
  const pendingPrices = amount === null ? pendingWalletPrices(source, valuationDay) : undefined;
  changes.push({ bookId, sourceId, reason: "exit", day: toDay, valuationDay, amount,
    ...(pendingPrices && { pendingPrices }) });
}

function followAmount(source: BookSource, assetKey: string, day: string, exit: ScopeChange | undefined) {
  const holding = source.snapshot.holdings.find(row => row.sourceAsset === assetKey);
  const price = walletPrice(holding, day);
  if (price === null) return null;
  if (!exit) return evmAssetFilter(source)(assetKey) ? evmAssetAmount(source, assetKey) : null;
  // 整源退出时，待定关注和退出必须按同一份冻结数量补价。
  const frozen = exit.pendingPrices?.positions.find(row => row.assetKey === assetKey);
  return frozen ? decimalMultiply(frozen.quantity, price) : null;
}

export function resolveScopeValues(state: InvestmentBookState, facts: InvestmentBookFacts, source: BookSource) {
  if (source.kind === "manual") return reconcileManualScope(state, facts, [source]);

  const changes = state.scopeChanges ?? [];
  const day = shanghaiDay(source.snapshot.syncedAt);

  let changed = false;
  for (const row of changes) {
    if (row.reason === "removed" || row.sourceId !== source.id || row.amount !== null) continue;
    const member = state.members.find(m => m.sourceId === source.id && m.bookId === row.bookId &&
      (appliesToMember(row, m) || (row.reason === "follow" && m.toDay === row.day && m.fromDay !== row.day)));
    if (!member) continue;
    const exit = changes.find(item => item.reason === "exit" && item.sourceId === source.id && item.bookId === member.bookId && item.day === day);
    const boundaryDay = row.reason === "exit" ? row.valuationDay ?? row.day : row.day;
    if (row.reason !== "follow" && day !== boundaryDay) continue;
    const previous = row.amount;
    const pending = row.pendingPrices;
    const remaining = pending?.positions.length;
    const convert = (amount: string | null) => amount === null ? null :
      convertCurrencyAmount(amount, "USD", investmentBook(member.bookId).currency, source.snapshot.exchangeRates);
    const filled = pending ? convert(fillWalletPrices(pending, source, day)) : null;
    if (remaining !== pending?.positions.length) changed = true;
    if (row.reason === "follow" && day >= row.day && (!member.toDay || day <= member.toDay)) {
      row.amount = convert(followAmount(source, row.assetKey, day, exit));
    } else if (row.reason === "unfollow") {
      if (filled !== null) row.amount = decimalSubtract("0", filled);
    } else if (row.reason === "join" || row.reason === "exit") {
      // 未冻结到退出持仓时，之后的整份快照无法证明退出时数量。
      if (row.reason === "exit" && isEvmWatchSourceKind(source.kind) && !pending) continue;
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
  const member = state.members.findLast(row => row.sourceId === sourceId);
  const day = shanghaiDay(new Date());
  const changes = state.scopeChanges ?? [];
  const opening = member && openingDay(state, member);
  // 删除账户后仅留账本级金额，不能保留来源标识或合约地址。
  state.scopeChanges = changes.flatMap((row): typeof changes => {
    if (row.reason === "removed" || row.sourceId !== sourceId) return [row];
    const interval = state.members.find(m => m.sourceId === sourceId && row.bookId === m.bookId && appliesToMember(row, m));
    const opening = interval && openingDay(state, interval);
    if (!opening || row.day < opening || (row.reason === "join" && row.day === opening)) return [];
    if (!source || !interval) return [];
    const amount = row.reason === "join" ? resolveJoinFunding(row, state.records, state.members).amount : row.amount;
    return [{ reason: "removed", day: row.day, bookId: row.bookId, amount }];
  });
  if (!source || !member?.confirmed || !isBookMemberOnDay(member, day)) return;
  if (!opening) return;
  const erasedFrom = member.fromDay && member.fromDay > opening ? member.fromDay : opening;
  const amount = boundaryValue(facts, member, day, source) ??
    boundaryValue(facts, member, shanghaiDay(source.snapshot.syncedAt), source);
  state.scopeChanges.push({ bookId: member.bookId, reason: "removed", day, ...(erasedFrom < day && { erasedFrom }),
    amount: amount === null ? null : decimalSubtract("0", amount) });
}
