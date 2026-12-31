import type { BookRecord } from "./investment-books";
import { createTimeWeightedSum, decimalAdd, decimalCompare, decimalSubtract } from "./decimal";
import type { BookMember, InvestmentBookId } from "./source-investment-book";
import { isBookMemberOnDay } from "./source-investment-book";

/** 账本原币的带符号市值。null 表示边界金额尚无依据，不是零。 */
export type ScopeChange = {
  bookId: InvestmentBookId;
  day: string;
  amount: string | null;
  /** 缺价时冻结边界持仓，补齐后只留调整金额。 */
  pendingPrices?: { valued: string; positions: { assetKey: string; quantity: string }[] };
} & (
  | { reason: "join"; sourceId: string; needsFundingReview?: true }
  /** 未留存估值日的旧退出经核对仍不能确定日期时为 null。 */
  | { reason: "exit"; sourceId: string; valuationDay?: string | null; requiresExactBalance?: true }
  | { reason: "follow" | "unfollow"; sourceId: string; assetKey: string }
  | { reason: "removed"; erasedFrom?: string }
);

type Join = Extract<ScopeChange, { reason: "join" }>;

// 更改投资分类只移动已有余额，与手工入金无关。
function categoryTransfer(join: Join, members: readonly BookMember[]) {
  return members.some(member => member.categoryStart && member.sourceId === join.sourceId &&
    member.bookId === join.bookId && member.fromDay === join.day && isBookMemberOnDay(member, join.day));
}

export function matchesJoin(change: ScopeChange, bookId: InvestmentBookId, day: string, amount: string,
  members: readonly BookMember[]): change is Join {
  return change.reason === "join" && change.bookId === bookId && change.day === day &&
    change.amount !== null && decimalCompare(change.amount, amount) === 0 && !categoryTransfer(change, members);
}

// 同日同额只能提示核对。明确关联的入金仍全额计入本金，原始纳入市值保持不变。
export function resolveJoinFunding(join: Join, records: readonly BookRecord[], members: readonly BookMember[]): Join {
  const amount = join.amount;
  if (amount === null || categoryTransfer(join, members)) return join;
  const deposits = records.filter(row => row.kind === "deposit" && !row.voidedAt &&
    row.bookId === join.bookId && row.day === join.day);
  const linked = deposits.find(row => row.joinSourceId === join.sourceId);
  if (linked && !linked.joinNeedsReview && decimalCompare(linked.amount, amount) === 0) return { ...join, amount: "0" };
  if (linked || deposits.some(row => row.joinSourceId === undefined && row.origin === "manual" &&
      decimalCompare(row.amount, amount) === 0)) {
    return { ...join, amount: null, needsFundingReview: true };
  }
  return join;
}

// 仅移动纳入日可能暂时使范围为空。保留原退出证据，但不产生退出调整。
export function appliesToMember(change: ScopeChange, member: BookMember) {
  return member.confirmed && (change.reason === "exit"
    ? member.toDay === change.day && member.fromDay !== change.day
    : isBookMemberOnDay(member, change.day));
}

export function effectiveScopeChanges(changes: readonly ScopeChange[] = [], members: BookMember[],
  bookId: InvestmentBookId, openingDay: string | undefined, records: readonly BookRecord[]) {
  return changes.filter(change => {
    if (change.bookId !== bookId || !openingDay || change.day < openingDay) return false;
    // 期初日已在账内的来源属于起始组合，本金和当日出入金已单独入账。
    if (change.reason === "join" && change.day === openingDay) return false;
    if (change.reason === "removed") return true;
    return members.some(row => row.sourceId === change.sourceId && row.bookId === bookId && appliesToMember(change, row));
  }).map(row => row.reason === "join" ? resolveJoinFunding(row, records, members) : row);
}

/** 范围调整与资金流共用时间权重，但始终独立于累计净投入和出入金。 */
export function indexScopeChanges(changes: readonly ScopeChange[], start: string) {
  const pending = changes.filter(row => row.amount === null);
  // 永久删除会清除该来源的历史分项。被清除的端点不能与删除后的余额相减。
  const erased = changes.flatMap(row => row.reason === "removed" && row.erasedFrom
    ? [{ from: row.erasedFrom, until: row.day }] : []);
  const unavailable = (day: string) => erased.some(row => row.from <= day && day < row.until);
  const totals = createTimeWeightedSum(Date.parse(start), changes.flatMap(({ day, amount }) =>
    amount === null ? [] : [{ time: Date.parse(day), amount }]));
  return (end: string, after?: string) => {
    if (unavailable(end) || (after && unavailable(after))) return null;
    if (pending.some(row => row.day <= end && (!after || row.day > after))) return null;
    return totals(Date.parse(end), after ? Date.parse(after) : undefined);
  };
}

export function performanceBasis<T extends { net: string; weightedSum: string }>(
  flows: T, scope: ReturnType<ReturnType<typeof indexScopeChanges>>,
) {
  if (!scope) return null;
  if (!scope.hasFlows) return flows;
  return { ...flows, net: decimalAdd(flows.net, scope.net),
    weightedSum: decimalAdd(flows.weightedSum, scope.weightedSum) };
}

export function investmentGain(total: string | null, capital: string | null, adjustment: string | null) {
  return total === null || capital === null || adjustment === null ? null :
    decimalSubtract(decimalSubtract(total, capital), adjustment);
}
