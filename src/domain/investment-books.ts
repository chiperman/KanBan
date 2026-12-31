import { type SourceHistoryByDay } from "@/domain/source-history-projection";
import { offsetDay } from "./calendar-day";
import { isEvmManagedAssetKey } from "./evm-token-preferences";
import { effectiveScopeChanges, indexScopeChanges, investmentGain, performanceBasis, type ScopeChange } from "./valuation-scope";
import { isCalendarDay, isIsoInstant, isRecord } from "@/shared/guards";
import { decimalAdd, decimalCompare, decimalSubtract, decimalToFixed } from "@/domain/decimal";
import { hasCurrentAssetBalance, shanghaiDay } from "@/domain/daily-asset-snapshots";
import { compareObservationTimes, type DailyAssetSourceSnapshot } from "@/domain/asset-history";
import { cryptoBasisLabel, cryptoPriority, usableCryptoObservation, verifiedCryptoBasis, type CryptoBasis } from "@/domain/crypto-history";
import { createBookCarryLimit, isBookMemberOnDay, sourceInvestmentBookId, type BookMember, type InvestmentBookId, type SourceBookIdentity } from "@/domain/source-investment-book";
import { isSourceInvestmentRecordAmount, parseSourceInvestmentRecordInput, type SourceInvestmentRecord, type SourceInvestmentRecordKind } from "@/domain/source-investment-records";
import { buildTotalValuation, type ValuationSource } from "@/domain/valuation";
import { createDailyCashflowTotals, createInvestmentPointCalculator, modifiedDietzReturn, type InvestmentCashflow } from "@/domain/investment-cashflows";
import { indexManualRecords, type ManualAssetRecord } from "@/domain/manual-asset-records";
import { assertHistoryAccountBindings, parseSourceInvestmentHistory, type SourceInvestmentHistory } from "@/domain/source-investment-history";
import { rangeDays } from "@/domain/investment-performance-trend";
import type { ScopedObservations } from "@/domain/total-asset-trend";

export const INVESTMENT_BOOKS = [
  { id: "us-stocks", name: "美股", currency: "USD", automatic: true },
  { id: "a-shares", name: "A股", currency: "CNY", automatic: false },
  { id: "crypto", name: "虚拟货币", currency: "USD", automatic: true },
] as const;
export type { InvestmentBookId } from "@/domain/source-investment-book";
export type BookSource = ValuationSource & { lifecycle?: string };
export type BookMemberSource = Pick<BookSource, "id" | "label" | "hasManualRecord" | keyof SourceBookIdentity> & {
  snapshot: Pick<BookSource["snapshot"], "syncedAt">;
};
export type BookRecord = {
  id: string;
  bookId: InvestmentBookId;
  day: string;
  kind: SourceInvestmentRecordKind;
  amount: string;
  currency: "USD" | "CNY" | "HKD";
  note: string;
  recordedAt: string;
  origin: "import" | "manual" | "legacy" | "statement" | "provider";
  originKey: string;
  /** 入金与来源纳入为同笔时记录来源 ID，null 为确认独立，未提供表示未核对。 */
  joinSourceId?: string | null;
  /** 已确认的纳入依据发生变化，保留原关联供核对，不能随金额恢复自动生效。 */
  joinNeedsReview?: true;
  voidedAt?: string;
  replacesId?: string;
  valuationSource?: "manual" | "automatic";
};
export interface InvestmentBookState {
  version: 1;
  records: BookRecord[];
  members: BookMember[];
  scopeChanges?: ScopeChange[];
  legacyLinks: Array<{ cashflowId: string; recordId: string }>;
  unassignedLegacyIds: string[];
  historyThroughDay: Partial<Record<InvestmentBookId, string>>;
  imports: SourceInvestmentHistory[];
}
export type BookViewState = Pick<InvestmentBookState,
  "members" | "scopeChanges" | "records" | "unassignedLegacyIds" | "historyThroughDay"
>;

export type ManualAssetWrite = {
  entry: "source" | "book";
  sourceId: string;
  value: unknown;
  previous: unknown;
  capturedAt: string;
  choices?: unknown;
};

export type BookMemberChange = Omit<BookMember, "confirmed"> & {
  previous: Pick<BookMember, "fromDay" | "toDay" | "confirmed">;
};

export interface InvestmentBookStore {
  readStoredInvestmentBooks(): Promise<InvestmentBookState | undefined>;
  readInvestmentBooks(): Promise<InvestmentBookState>;
  saveBookRecord(bookId: InvestmentBookId, value: unknown, capturedAt: string, choices?: unknown): Promise<void>;
  saveManualAsset(command: ManualAssetWrite): Promise<void>;
  voidBookRecord(bookId: InvestmentBookId, id: string, previous: unknown, capturedAt: string): Promise<void>;
  importBookHistory(bookId: InvestmentBookId, value: unknown, capturedAt: string, choices?: unknown): Promise<void>;
  confirmBookMember(change: BookMemberChange, capturedAt: string): Promise<void>;
  resolveLegacyCashflow(bookId: InvestmentBookId, cashflowId: string, recordId: string | null, previous: unknown): Promise<void>;
  removeSourceData(sourceId: string, sourceRecordIds?: readonly string[]): Promise<void>;
}
export type BookValuationConflict = {
  key: string;
  day: string;
  currency: "USD" | "CNY";
  existingAmount: string;
  incomingAmount: string;
  existingLabel: string;
  incomingLabel: string;
};
export type BookValuationChoice = {
  key: string;
  choice: "existing" | "incoming";
};

function isConflictAmount(value: unknown): value is string {
  return typeof value === "string" && /^-?\d+(?:\.\d+)?$/.test(value);
}

/** 冲突是跨服务与请求边界的结构化结果，不依赖错误类的模块身份。 */
export function isBookValuationConflictList(value: unknown): value is BookValuationConflict[] {
  if (!Array.isArray(value) || !value.length) return false;
  const keys = new Set<string>();
  const days = new Set<string>();
  const currency = value[0]?.currency;
  if (currency !== "CNY" && currency !== "USD") return false;
  for (const row of value) {
    if (!isRecord(row) || row.currency !== currency ||
        typeof row.key !== "string" || !/^[a-f0-9]{64}$/.test(row.key) || keys.has(row.key) ||
        !isCalendarDay(row.day) || days.has(row.day) ||
        typeof row.existingLabel !== "string" || !row.existingLabel.trim() ||
        typeof row.incomingLabel !== "string" || !row.incomingLabel.trim() ||
        !isConflictAmount(row.existingAmount) || !isConflictAmount(row.incomingAmount) ||
        decimalCompare(row.existingAmount, row.incomingAmount) === 0) return false;
    keys.add(row.key);
    days.add(row.day);
  }
  return true;
}

export class InvalidInvestmentBookError extends Error {}

export function investmentBook(id: unknown) {
  const book = INVESTMENT_BOOKS.find(book => book.id === id);
  if (!book) throw new InvalidInvestmentBookError("投资账本无效");
  return book;
}
export const sourceBookId = sourceInvestmentBookId;

function sameBookAmount(previous: BookRecord, amount: string) {
  return previous.amount === amount ||
    (isSourceInvestmentRecordAmount(amount, previous.kind) && decimalCompare(previous.amount, amount) === 0);
}

export function changesBookRecord(
  previous: BookRecord, next: Pick<BookRecord, "day" | "amount" | "currency" | "note" | "valuationSource" | "joinSourceId">,
) {
  return previous.day !== next.day || previous.currency !== next.currency ||
    previous.note.trim() !== next.note.trim() || previous.joinSourceId !== next.joinSourceId ||
    (previous.joinNeedsReview === true && next.joinSourceId !== undefined) ||
    (previous.valuationSource ?? "manual") !== (next.valuationSource ?? "manual") ||
    !sameBookAmount(previous, next.amount);
}

export function keepsAutomaticValuation(previous: BookRecord | undefined, day: string, amount: string) {
  return previous?.valuationSource === "automatic" && previous.day === day && sameBookAmount(previous, amount);
}

export async function bookVoidCheckKey(row: BookRecord) {
  const fields = Object.keys(row).filter(key => key !== "voidedAt").sort();
  const data = new TextEncoder().encode(JSON.stringify(row, fields));
  const digest = await crypto.subtle.digest("SHA-256", data);
  return row.day + "." + Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, "0")).join("");
}

export async function findBookVoidCheck(rows: BookRecord[], bookId: InvestmentBookId, key: unknown) {
  if (typeof key !== "string" || !/^\d{4}-\d{2}-\d{2}\.[a-f0-9]{64}$/.test(key)) return;
  const day = key.slice(0, 10);
  for (const row of rows) {
    if (row.bookId === bookId && row.day === day && await bookVoidCheckKey(row) === key) {
      return { key, id: row.id };
    }
  }
}

export const dailyAssetRecordId = (sourceId: string, day: string) => `longbridge-daily:${sourceId}:${day}`;

function dailyAssetMember(row: BookRecord, members: readonly BookMember[]) {
  return members.find(member => member.bookId === row.bookId && row.id === dailyAssetRecordId(member.sourceId, row.day));
}

/** 长桥单个账户的每日资产仅在它是当天唯一已确认的美股来源时代表整账。 */
export function dailyAssetSourceId(members: readonly BookMember[], day: string) {
  let sourceId: string | null = null;
  for (const member of members) {
    if (member.bookId !== "us-stocks" || !isBookMemberOnDay(member, day)) continue;
    if (!member.confirmed || sourceId !== null) return null;
    sourceId = member.sourceId;
  }
  return sourceId;
}

export function isBookRecordInScope(row: BookRecord, members: readonly BookMember[]) {
  if (row.origin !== "provider") return true;
  const sourceId = dailyAssetSourceId(members, row.day);
  return sourceId !== null && row.id === dailyAssetRecordId(sourceId, row.day);
}

export function manualRecordsForBook(members: readonly BookMember[], records: readonly ManualAssetRecord[]) {
  return records.filter(record => members.some(member =>
    member.sourceId === record.sourceId && member.confirmed && isBookMemberOnDay(member, record.day)));
}

/** 手工账本按当天来源范围汇总余额；缺少任一必要来源时不能拿部分金额对账。 */
export function createManualBookBalance(
  members: readonly BookMember[],
  currency: ManualAssetRecord["currency"],
  records: readonly ManualAssetRecord[],
) {
  const manualBySource = indexManualRecords(records);
  return (day: string, update?: Pick<ManualAssetRecord, "sourceId" | "currency" | "amount">) => {
    const amounts: string[] = [];
    const previous: ManualAssetRecord[] = [];
    for (const member of members) {
      if (!isBookMemberOnDay(member, day)) continue;
      const record = manualBySource.get(member.sourceId)?.(day);
      const selected = member.sourceId === update?.sourceId ? update : record;
      if (!member.confirmed || selected?.currency !== currency) return null;
      if (record) previous.push(record);
      amounts.push(selected.amount);
    }
    return amounts.length ? { amount: decimalAdd(...amounts), previous } : null;
  };
}

export function manualBookValuations(
  members: readonly BookMember[], currency: ManualAssetRecord["currency"], records: readonly ManualAssetRecord[],
) {
  const days = new Set(manualRecordsForBook(members, records).map(record => record.day));
  const balanceOn = createManualBookBalance(members, currency, records);
  return { days, on: (day: string) => days.has(day) ? balanceOn(day) : null };
}

export function activeBookRecords(state: Pick<BookViewState, "records">, bookId: InvestmentBookId) {
  return state.records.filter(row => row.bookId === bookId && !row.voidedAt);
}

export function bookValuationMoveIssue(rows: readonly BookRecord[], record: BookRecord, day: string) {
  if (record.day === day || record.kind !== "valuation") return null;
  if (investmentBook(record.bookId).automatic) return "更正自动账本的资产金额时不能更改日期";
  const occupied = rows.some(row => row.bookId === record.bookId && row.kind === "valuation" &&
    row.day === day && !row.voidedAt);
  return occupied ? `${day} 已有账本总额，请更正当天的记录或选择其他日期。` : null;
}

export function bookFundingDateIssue(
  rows: readonly BookRecord[], bookId: InvestmentBookId, draft?: Pick<BookRecord, "day" | "kind" | "replacesId">,
) {
  let opening = draft?.kind === "opening" ? draft.day : undefined;
  let first = draft?.kind === "deposit" || draft?.kind === "withdrawal" ? draft.day : undefined;
  for (const row of rows) {
    if (row.bookId !== bookId || row.voidedAt || row.id === draft?.replacesId || row.kind === "valuation") continue;
    if (row.kind === "opening") {
      if (opening) {
        const dates = opening === row.day ? opening : [opening, row.day].sort().join(" 和 ");
        return `期初本金只能设置一次，请核对 ${dates} 的记录。`;
      }
      opening = row.day;
    } else if (!first || row.day < first) {
      first = row.day;
    }
  }
  return opening && first && first < opening
    ? `首笔出入金（${first}）早于期初本金（${opening}），请核对日期。`
    : null;
}

export function linkedFundingRecordIds(state: Pick<InvestmentBookState, "records" | "legacyLinks">) {
  const linked = new Set<string>();
  if (!state.legacyLinks.length) return linked;
  const successors = new Map<string, string>();
  for (const row of state.records) {
    if (row.replacesId && row.kind !== "valuation") successors.set(row.replacesId, row.id);
  }
  for (const link of state.legacyLinks) {
    for (let id: string | undefined = link.recordId; id; id = successors.get(id)) {
      if (linked.has(id)) throw new InvalidInvestmentBookError("该记录或其原件已关联另一笔旧资金，请逐笔核对");
      linked.add(id);
    }
  }
  return linked;
}

function historyIdPart(value: string) {
  if (!value.isWellFormed()) throw new InvalidInvestmentBookError("历史平台、账户或记录编号含有无效字符");
  return encodeURIComponent(value);
}
export function bookHistoryPrefix(history: Pick<SourceInvestmentHistory, "provider" | "accountId">): string {
  return `history:${historyIdPart(history.provider)}:${historyIdPart(history.accountId)}`;
}
function bookHistoryRecords(history: SourceInvestmentHistory, bookId: InvestmentBookId): BookRecord[] {
  const prefix = bookHistoryPrefix(history);
  const opening = { ...history.openingInvestment, id: "opening", kind: "opening" as const };
  return [opening, ...history.records].map(row => {
    // 原始 ID 会编码冒号，独立前缀可避免外部 opening 与合成期初冲突。
    const suffix = row.kind !== "opening" && row.id === "opening" ? "record:opening" : historyIdPart(row.id);
    const id = `${prefix}:${suffix}`;
    text(id);
    return {
      day: row.day, kind: row.kind, amount: decimalAdd("0", row.amount), id, bookId,
      currency: investmentBook(bookId).currency, origin: "import", originKey: id,
      recordedAt: history.importedAt, note: (row.kind === "opening" ? history.openingBasis : `${history.provider} · ${history.accountName} · 原始记录 ${row.id}`).slice(0, 1000),
    };
  });
}
export function prepareBookHistoryImport(bookId: InvestmentBookId, value: unknown) {
  const history = parseSourceInvestmentHistory(value);
  const book = investmentBook(bookId);
  if (history.currency !== book.currency) throw new InvalidInvestmentBookError("导入币种与账本不一致");
  return { book, history, records: bookHistoryRecords(history, bookId) };
}
function assertDay(value: unknown): asserts value is string {
  if (!isCalendarDay(value)) throw new InvalidInvestmentBookError("账本日期无效");
}
function text(value: unknown): asserts value is string {
  if (typeof value !== "string" || !value.trim()) throw new InvalidInvestmentBookError("账本标识无效");
  if (value.length > 10000) throw new InvalidInvestmentBookError("账本标识过长");
}
function validateCorrections(records: ReadonlyMap<string, BookRecord>) {
  const successors = new Map<string, BookRecord>();
  for (const row of records.values()) {
    if (!row.replacesId) continue;
    const old = records.get(row.replacesId);
    if (!old?.voidedAt || old.id === row.id || old.bookId !== row.bookId || old.kind !== row.kind) throw new InvalidInvestmentBookError("账本更正关联无效");
    if (successors.has(old.id) || compareObservationTimes(old.voidedAt, row.recordedAt) !== 0) throw new InvalidInvestmentBookError("账本更正顺序无效");
    successors.set(old.id, row);
  }
  if (!successors.size) return;
  let reachable = 0;
  for (const root of records.values()) {
    if (root.replacesId) continue;
    for (let next = successors.get(root.id); next; next = successors.get(next.id)) reachable++;
  }
  if (reachable !== successors.size) throw new InvalidInvestmentBookError("账本更正存在循环");
}

export function validateInvestmentBookState(value: unknown): InvestmentBookState {
  if (!value || typeof value !== "object") throw new InvalidInvestmentBookError("账本数据无效");
  const state = value as InvestmentBookState;
  if (state.version !== 1 || !Array.isArray(state.records) || !Array.isArray(state.members) ||
      !Array.isArray(state.legacyLinks) || !Array.isArray(state.unassignedLegacyIds) ||
      !Array.isArray(state.imports) || !state.historyThroughDay || typeof state.historyThroughDay !== "object" || Array.isArray(state.historyThroughDay)) throw new InvalidInvestmentBookError("账本版本或记录无效");
  const imports = state.imports.map(parseSourceInvestmentHistory);
  for (const [id, day] of Object.entries(state.historyThroughDay)) { investmentBook(id); assertDay(day); }
  const recordsById = new Map<string, BookRecord>();
  const origins = new Set<string>(), links = new Set<string>();
  for (const row of state.records) {
    if (!row || typeof row !== "object") throw new InvalidInvestmentBookError("账本记录无效");
    const book = investmentBook(row.bookId);
    text(row.id);
    if (!["opening", "deposit", "withdrawal", "valuation"].includes(row.kind)) throw new InvalidInvestmentBookError("账本记录类型无效");
    // Imported identities include the external account and may exceed the manual form's ID limit.
    const parsed = parseSourceInvestmentRecordInput({ ...row, id: "validated-book-record", ...(row.origin === "import" ? { kind: "valuation" } : {}) }, row.recordedAt);
    const pendingStatementFX = row.origin === "statement" && book.id === "us-stocks" &&
      parsed.currency === "HKD" && (row.kind === "deposit" || row.kind === "withdrawal");
    if ((book.currency !== parsed.currency && !pendingStatementFX) || !["import", "manual", "legacy", "statement", "provider"].includes(row.origin) ||
        (row.origin === "provider" && (row.kind !== "valuation" || row.bookId !== "us-stocks")) ||
        (row.valuationSource !== undefined && (!book.automatic || row.kind !== "valuation" || row.origin !== "manual" ||
          (row.valuationSource !== "manual" && row.valuationSource !== "automatic"))) ||
        typeof row.note !== "string" || row.note.length > 1000) throw new InvalidInvestmentBookError("账本币种或记录来源无效");
    text(row.originKey);
    if (row.replacesId !== undefined) text(row.replacesId);
    if (recordsById.has(row.id) || origins.has(row.originKey)) throw new InvalidInvestmentBookError("账本记录重复");
    if (row.voidedAt !== undefined && (!isIsoInstant(row.voidedAt) || compareObservationTimes(row.voidedAt, row.recordedAt) < 0)) {
      throw new InvalidInvestmentBookError("作废时间无效或早于记账时间");
    }
    recordsById.set(row.id, row);
    origins.add(row.originKey);
  }
  for (const book of INVESTMENT_BOOKS) {
    const rows = activeBookRecords(state, book.id);
    const issue = bookFundingDateIssue(rows, book.id);
    if (issue) throw new InvalidInvestmentBookError(issue);
    const days = rows.filter(row => row.kind === "valuation" && row.origin !== "provider").map(row => row.day);
    if (new Set(days).size !== days.length) throw new InvalidInvestmentBookError("同本账同日只能有一条有效账本总额");
  }
  validateCorrections(recordsById);
  const importedIds = new Set<string>();
  assertHistoryAccountBindings(imports);
  const memberBooks = new Map<string, BookMember[]>();
  for (const member of state.members) {
    text(member.sourceId); investmentBook(member.bookId);
    if ((member.categoryStart !== undefined && (member.categoryStart !== true || !member.fromDay)) ||
        (member.categoryEnd !== undefined && (member.categoryEnd !== true || !member.toDay))) {
      throw new InvalidInvestmentBookError("投资分类生效范围无效");
    }
    const intervals = memberBooks.get(member.sourceId) ?? [];
    if (intervals.some(other => (!other.toDay || !member.fromDay || other.toDay > member.fromDay) &&
        (!member.toDay || !other.fromDay || member.toDay > other.fromDay)) || typeof member.confirmed !== "boolean") throw new InvalidInvestmentBookError("账本来源重复或状态无效");
    if (member.fromDay !== null) assertDay(member.fromDay);
    if (member.toDay !== null) {
      assertDay(member.toDay);
      if (member.fromDay !== null && member.toDay < member.fromDay) throw new InvalidInvestmentBookError("来源退出日期早于加入日期");
    }
    memberBooks.set(member.sourceId, [...intervals, member]);
  }
  if (state.scopeChanges !== undefined) {
    if (!Array.isArray(state.scopeChanges)) throw new InvalidInvestmentBookError("估值范围记录无效");
    for (const change of state.scopeChanges) {
      if (!isRecord(change) || "localFunding" in change) throw new InvalidInvestmentBookError("估值范围记录无效");
      investmentBook(change.bookId);
      assertDay(change.day);
      if (change.reason === "exit" && change.requiresExactBalance !== undefined &&
          (change.requiresExactBalance !== true || (change.valuationDay !== null && change.valuationDay !== offsetDay(change.day, -1)))) {
        throw new InvalidInvestmentBookError("历史退出余额依据无效");
      }
      if (change.reason === "exit" && change.valuationDay != null) {
        assertDay(change.valuationDay);
        if (change.valuationDay !== change.day && change.valuationDay !== offsetDay(change.day, -1)) {
          throw new InvalidInvestmentBookError("退出估值日期无效");
        }
      }
      const prices = change.pendingPrices;
      if (prices !== undefined && (change.amount !== null ||
          change.reason === "removed" || change.reason === "follow" || !isRecord(prices) ||
          !isConflictAmount(prices.valued) || decimalCompare(prices.valued, "0") < 0 ||
          !Array.isArray(prices.positions) ||
          prices.positions.some(row => !isRecord(row) || typeof row.assetKey !== "string" ||
            !isEvmManagedAssetKey(row.assetKey) || !isConflictAmount(row.quantity) ||
            decimalCompare(row.quantity, "0") < 0 || (change.reason === "unfollow" && row.assetKey !== change.assetKey)))) {
        throw new InvalidInvestmentBookError("待补价持仓无效");
      }
      if (change.reason === "removed" && change.erasedFrom !== undefined) assertDay(change.erasedFrom);
      if (!["join", "exit", "follow", "unfollow", "removed"].includes(change.reason) ||
          (change.reason !== "removed" && !state.members.some(member =>
            member.bookId === change.bookId && member.sourceId === change.sourceId)) ||
          ((change.reason === "follow" || change.reason === "unfollow") &&
            (typeof change.assetKey !== "string" || !isEvmManagedAssetKey(change.assetKey))) ||
          (change.amount !== null && !isConflictAmount(change.amount))) {
        throw new InvalidInvestmentBookError("估值范围变更无效");
      }
    }
  }
  const fundedJoins = new Set<string>();
  for (const row of state.records) {
    if (row.joinNeedsReview !== undefined && (row.joinNeedsReview !== true || typeof row.joinSourceId !== "string")) {
      throw new InvalidInvestmentBookError("待核对的纳入来源无效");
    }
    if (row.joinSourceId === undefined) continue;
    if (row.kind !== "deposit" || row.origin !== "manual") throw new InvalidInvestmentBookError("只有手工入金可核对来源纳入");
    if (row.joinSourceId === null) continue;
    text(row.joinSourceId);
    if (row.voidedAt) continue;
    if (fundedJoins.has(row.day + ":" + row.joinSourceId) || !state.scopeChanges?.some(change =>
        change.reason === "join" && change.sourceId === row.joinSourceId &&
        change.day === row.day && change.bookId === row.bookId)) {
      throw new InvalidInvestmentBookError("纳入与入金关联重复或已变化，请先核对原入金");
    }
    fundedJoins.add(row.day + ":" + row.joinSourceId);
  }
  const cutoffs: InvestmentBookState["historyThroughDay"] = {};
  for (const history of imports) {
    const prefix = bookHistoryPrefix(history);
    const bookId = recordsById.get(`${prefix}:opening`)?.bookId;
    if (!bookId || history.currency !== investmentBook(bookId).currency) throw new InvalidInvestmentBookError("导入原件缺少账本记录或币种不一致");
    const memberBook = memberBooks.get(history.sourceId);
    if (memberBook && !memberBook.some(member => member.bookId === bookId)) throw new InvalidInvestmentBookError("导入原件与来源所属账本不一致");
    for (const expected of bookHistoryRecords(history, bookId)) {
      const original = recordsById.get(expected.id);
      if (original?.origin !== "import" || original.bookId !== bookId || original.originKey !== expected.originKey ||
          original.day !== expected.day || original.kind !== expected.kind || original.currency !== expected.currency ||
          decimalCompare(original.amount, expected.amount) !== 0) throw new InvalidInvestmentBookError("导入原件与账本记录不一致");
      importedIds.add(original.id);
    }
    cutoffs[bookId] = [cutoffs[bookId] ?? "", history.reconciliation.asOf].sort().at(-1)!;
  }
  if (state.records.some(row => row.origin === "import" && !importedIds.has(row.id)) ||
      INVESTMENT_BOOKS.some(book => state.historyThroughDay[book.id] !== cutoffs[book.id])) throw new InvalidInvestmentBookError("历史衔接日期或导入记录与原件不一致");
  for (const row of state.records) {
    if (row.origin !== "provider") continue;
    if (row.id !== row.originKey || !dailyAssetMember(row, state.members)) {
      throw new InvalidInvestmentBookError("长桥每日资产与来源或日期不匹配");
    }
  }
  for (const link of state.legacyLinks) {
    text(link.cashflowId);
    const record = recordsById.get(link.recordId);
    if (!record || record.kind === "valuation" || links.has(link.cashflowId)) throw new InvalidInvestmentBookError("历史资金关联无效");
    links.add(link.cashflowId);
  }
  linkedFundingRecordIds(state);
  for (const id of state.unassignedLegacyIds) {
    text(id);
    if (links.has(id)) throw new InvalidInvestmentBookError("历史资金归属重复");
    links.add(id);
  }
  return { ...state, imports };
}

export function legacyFundingKind(kind: InvestmentCashflow["kind"]) {
  return kind === "initial-investment" ? "opening" : kind === "external-withdrawal" ? "withdrawal" : "deposit";
}

export function createLegacyCashflowMatcher(flow: InvestmentCashflow) {
  const day = shanghaiDay(flow.occurredAt);
  const kind = legacyFundingKind(flow.kind);
  return (row: BookRecord) =>
    row.day === day && row.currency === flow.currency &&
    (row.kind === kind || (kind === "opening" && row.kind === "deposit")) &&
    decimalCompare(row.amount, flow.amount) === 0;
}

export function legacyCashflowReview(
  flow: InvestmentCashflow, state: Pick<BookViewState, "records">, bookId: InvestmentBookId, linked: ReadonlySet<string>,
) {
  const { id, kind, occurredAt, amount, currency, note, createdAt, updatedAt } = flow;
  const matches = createLegacyCashflowMatcher(flow);
  const candidates = activeBookRecords(state, bookId).filter(row => !linked.has(row.id) && matches(row));
  return { bookId, id, kind, occurredAt, amount, currency, note, createdAt, updatedAt, candidates };
}

/** Every legacy fact is either explicitly linked or awaiting review, never silently dropped. */
export function validateBookLegacyCoverage(state: InvestmentBookState, cashflows: InvestmentCashflow[]): void {
  const assigned = new Set(state.unassignedLegacyIds);
  for (const link of state.legacyLinks) assigned.add(link.cashflowId);
  const cashflowsById = new Map(cashflows.map(flow => [flow.id, flow]));
  if (assigned.size !== cashflows.length || cashflowsById.size !== cashflows.length ||
      assigned.size !== state.unassignedLegacyIds.length + state.legacyLinks.length ||
      cashflows.some(flow => !assigned.has(flow.id))) {
    throw new InvalidInvestmentBookError("三本账与旧资金原件不一致");
  }
  if (!state.legacyLinks.length) return;
  const records = new Map(state.records.map(row => [row.id, row]));
  for (const link of state.legacyLinks) {
    const flow = cashflowsById.get(link.cashflowId)!;
    const record = records.get(link.recordId);
    if (!record) throw new InvalidInvestmentBookError("历史资金关联无效");
    if (!createLegacyCashflowMatcher(flow)(record)) {
      throw new InvalidInvestmentBookError("旧资金关联与原件不一致");
    }
  }
}

export function migrateInvestmentBooks(input: {
  sources: BookMemberSource[];
  histories: SourceInvestmentHistory[];
  sourceRecords: SourceInvestmentRecord[];
  cashflows: InvestmentCashflow[];
}): InvestmentBookState {
  const state: InvestmentBookState = { version: 1, records: [], members: [], legacyLinks: [], unassignedLegacyIds: [], historyThroughDay: {}, imports: input.histories };
  for (const source of input.sources) {
    const bookId = sourceBookId(source);
    if (bookId) state.members.push({ sourceId: source.id, bookId, fromDay: null, toDay: null, confirmed: true });
  }
  for (const history of input.histories) {
    const member = state.members.find(member => member.sourceId === history.sourceId);
    if (!member) throw new Error("导入历史无法确定所属账本，请先核对来源类别");
    if (investmentBook(member.bookId).currency !== history.currency) throw new Error("历史币种与账本币种不一致");
    state.historyThroughDay[member.bookId] = [state.historyThroughDay[member.bookId] ?? "", history.reconciliation.asOf].sort().at(-1)!;
    state.records.push(...bookHistoryRecords(history, member.bookId));
  }
  for (const row of input.sourceRecords) {
    const member = state.members.find(member => member.sourceId === row.sourceId);
    if (!member) throw new Error("手动投资历史无法确定所属账本");
    const superseded = row.kind === "valuation" && state.records.some(old => old.bookId === member.bookId && old.kind === "valuation" && old.day === row.day);
    state.records.push({ ...row, currency: row.currency as "USD" | "CNY", bookId: member.bookId, origin: "manual", originKey: `source-record:${row.id}`, note: "迁移自来源手动记账", ...(superseded ? { voidedAt: row.recordedAt } : {}) });
  }
  // Only link a complete, externally identified dataset. Equal date/amount alone is not identity.
  const linked = new Set<string>();
  for (const history of input.histories) {
    // 旧备注没有平台身份；账户 ID 重名或不是完整字段时留待人工核对。
    if (input.histories.some(other => other !== history && other.accountId === history.accountId)) continue;
    const candidates = input.cashflows.filter(flow => {
      const accounts = flow.note?.split(/[·\r\n]/).map(part => part.trim())
        .filter(part => part.startsWith("外部账户 "));
      return accounts?.length === 1 && accounts[0] === `外部账户 ${history.accountId}`;
    });
    const imported = state.records.filter(row => row.origin === "import" && row.originKey.startsWith(`${bookHistoryPrefix(history)}:`) && (row.kind === "deposit" || row.kind === "withdrawal"));
    if (!candidates.length || candidates.length !== imported.length) continue;
    const remaining = [...imported];
    const pairs: InvestmentBookState["legacyLinks"] = [];
    for (const flow of candidates) {
      const matches = remaining.filter(createLegacyCashflowMatcher(flow));
      if (matches.length !== 1) break;
      pairs.push({ cashflowId: flow.id, recordId: matches[0].id });
      remaining.splice(remaining.indexOf(matches[0]), 1);
    }
    if (pairs.length === candidates.length) for (const pair of pairs) { state.legacyLinks.push(pair); linked.add(pair.cashflowId); }
  }
  state.unassignedLegacyIds = input.cashflows.filter(flow => !linked.has(flow.id)).map(flow => flow.id);
  const validated = validateInvestmentBookState(state);
  validateBookLegacyCoverage(validated, input.cashflows);
  return validated;
}

export type BookPoint = {
  day: string;
  total: string | null;
  netInvestment: string | null;
  profit: string | null;
  returnRatio: string | null;
  basis: string;
};
export type BookValuation = {
  day: string;
  amount: string | null;
  basis: string;
  usesBookTotal?: true;
  estimate?: string;
  /** 参考估值所用的最早记录日，供资金和范围边界核对。来源估算没有可核对的记录日。 */
  estimateFromDay?: string;
  automatic?: { amount: string; at?: string; historyBasis?: CryptoBasis };
  record?: BookRecord;
  assetAction?: "补录" | "更新资产" | "修改";
};

type AutomaticValue = Pick<BookValuation, "day" | "amount" | "estimate" | "estimateFromDay"> & {
  syncedAt?: string;
  marketClose?: "official" | "pending";
  historyBasis?: CryptoBasis;
  unobserved?: boolean;
  missingAll?: boolean;
};

export function firstUnconvertedFundingDay(records: readonly BookRecord[], currency: BookRecord["currency"]) {
  return records.reduce<string | null>((day, row) =>
    (row.kind === "deposit" || row.kind === "withdrawal") && row.currency !== currency &&
    (day === null || row.day < day) ? row.day : day, null);
}

/** 固定起点的日末区间表现；起点当日资金已包含在起点资产内，不重复扣除。 */
export function createInvestmentBookIntervalAnalyzer(input: {
  points: readonly Pick<BookPoint, "day" | "total">[];
  state: BookViewState;
  bookId: InvestmentBookId;
  startDay: string;
}) {
  const points = new Map(input.points.map(point => [point.day, point]));
  const start = points.get(input.startDay);
  const records = activeBookRecords(input.state, input.bookId);
  const opening = records.find(record => record.kind === "opening");
  const currency = investmentBook(input.bookId).currency;
  const firstPendingFXDay = firstUnconvertedFundingDay(records, currency);
  const totals = createDailyCashflowTotals(records, input.startDay, "closing");
  const scope = indexScopeChanges(effectiveScopeChanges(input.state.scopeChanges, input.state.members,
    input.bookId, opening?.day, records), input.startDay);
  const fundingCompleteAtStart = opening !== undefined && opening.day <= input.startDay &&
    input.state.unassignedLegacyIds.length === 0;

  return (endDay: string) => {
    const end = points.get(endDay);
    const fundingComplete = fundingCompleteAtStart && opening.day <= endDay &&
      (firstPendingFXDay === null || firstPendingFXDay > endDay);
    const flows = fundingComplete ? totals(endDay) : null;
    const netCashflow = flows?.net ?? null;
    const basis = flows && performanceBasis(flows, scope(endDay, input.startDay));
    const profit = !basis || basis.span === null || start?.total == null || end?.total == null
      ? null : decimalSubtract(decimalSubtract(end.total, start.total), basis.net);
    const returnRatio = profit === null || !basis || start?.total == null
      ? null : modifiedDietzReturn(start.total, profit, basis);
    return { total: end?.total ?? null, netCashflow, profit, returnRatio };
  };
}

function bookObservations(
  bookId: InvestmentBookId, members: BookMember[], observations: ScopedObservations,
  records: readonly BookRecord[], historyDays: SourceHistoryByDay | undefined, includeHistory: boolean,
) {
  const roster = members.filter(member => member.bookId === bookId);
  const daily = new Map<string, Map<string, BookRecord>>();
  let firstValuation: string | undefined;
  const relevant = includeHistory || bookId === "us-stocks" ? records : [];
  for (const row of relevant) {
    if (row.bookId !== bookId || row.kind !== "valuation" || row.voidedAt) continue;
    if (row.origin === "provider") {
      const member = dailyAssetMember(row, roster.filter(m => isBookMemberOnDay(m, row.day)));
      if (!member?.confirmed || !isBookMemberOnDay(member, row.day)) continue;
      const sources = daily.get(row.day) ?? new Map<string, BookRecord>();
      sources.set(member.sourceId, row);
      daily.set(row.day, sources);
    }
    if (includeHistory && (!firstValuation || row.day < firstValuation)) firstValuation = row.day;
  }
  const observed = new Map(observations.map(row => [row.observation.day, row.byId]));
  if (historyDays) {
    for (const [day, sources] of historyDays) {
      if (roster.some(m => sources.has(m.sourceId))) observed.set(day, sources);
    }
  }
  return { roster, daily, firstValuation, observed };
}

function automaticAccountAmount(
  book: typeof INVESTMENT_BOOKS[number], day: string, row: DailyAssetSourceSnapshot | undefined,
  settlement: BookRecord | undefined, marketClose: AutomaticValue["marketClose"],
) {
  if (marketClose === "official") return row?.total.USD ?? null;
  const usable = book.id === "crypto" && row?.kind !== "manual"
    ? usableCryptoObservation(day, row)
    : row?.complete && (row.status ?? "complete") === "complete";
  return settlement?.amount ?? (row && usable ? row.total[book.currency] : null);
}

// 只随工作台的明细批次发送原币分项。估算、整账沿用和实时余额均不能拆成历史账户余额。
export function bookBalanceSnapshots(
  members: BookMember[], observations: ScopedObservations, records: readonly BookRecord[], historyDays: SourceHistoryByDay,
) {
  const days: Record<string, { sourceId: string; label?: string; amount: string | null }[]> = {};
  for (const book of INVESTMENT_BOOKS) {
    const { roster, daily, observed } = bookObservations(book.id, members, observations, records, historyDays, false);
    for (const day of new Set([...observed.keys(), ...daily.keys()])) {
      const rows = observed.get(day);
      const settlements = daily.get(day);
      const only = book.id === "us-stocks" && dailyAssetSourceId(roster, day);
      const close = only ? rows?.get(only)?.marketClose : undefined;
      for (const member of roster) {
        if (!member.confirmed || !isBookMemberOnDay(member, day)) continue;
        const { sourceId } = member;
        const row = rows?.get(sourceId);
        const settlement = settlements?.get(sourceId);
        if (!row && !settlement) continue;
        (days[day] ??= []).push({ sourceId, label: row?.label,
          amount: automaticAccountAmount(book, day, row, settlement, close) });
      }
    }
  }
  return { members, days };
}

export function automaticBookValues(
  bookId: InvestmentBookId,
  members: BookMember[],
  observations: ScopedObservations,
  throughDay?: string,
  records: readonly BookRecord[] = [],
  historyDays?: SourceHistoryByDay,
): AutomaticValue[] {
  const book = investmentBook(bookId);
  const { roster, daily, firstValuation, observed } = bookObservations(bookId, members, observations, records, historyDays, !!throughDay);
  if (!firstValuation && !daily.size && (!roster.length || !observed.size)) return [];
  const values: AutomaticValue[] = [];
  const previous = new Map<string, { amount: string; day: string }>();
  function collect(day: string, byId?: ScopedObservations[number]["byId"]) {
    const amounts: string[] = [];
    let missing = 0;
    let fresh = 0;
    let bookObserved = false;
    let historyBasis: CryptoBasis | undefined;
    let hasEstimated = false;
    let carriedFrom: string | undefined;
    let syncedAt: string | undefined;
    const settlements = daily.get(day);
    const sourceId = bookId === "us-stocks" && dailyAssetSourceId(roster, day);
    const marketClose = sourceId ? byId?.get(sourceId)?.marketClose : undefined;
    for (const member of roster) {
      if (!isBookMemberOnDay(member, day)) continue;
      const row = byId?.get(member.sourceId);
      const settlement = settlements?.get(member.sourceId);
      if (row || settlement) bookObserved = true;
      if (row?.historyBasis && (!historyBasis || cryptoPriority[row.historyBasis] < cryptoPriority[historyBasis])) {
        historyBasis = row.historyBasis;
      }
      const amount = automaticAccountAmount(book, day, row, settlement, marketClose);
      if (member.confirmed && amount != null) {
        amounts.push(amount);
        if (throughDay) {
          previous.set(member.sourceId, { amount, day });
          const time = marketClose === "official" ? row?.capturedAt : settlement?.recordedAt ?? row?.capturedAt;
          if (time && (!syncedAt || compareObservationTimes(time, syncedAt) > 0)) syncedAt = time;
        }
        fresh++;
      } else {
        missing++;
        if (throughDay) {
          const estimate = member.confirmed && row?.historyBasis === "estimated" ? row.total[book.currency] : null;
          if (estimate != null) {
            hasEstimated = true;
            amounts.push(estimate);
          } else {
            const last = previous.get(member.sourceId);
            if (last && isBookMemberOnDay(member, last.day)) {
              amounts.push(last.amount);
              if (!carriedFrom || last.day < carriedFrom) carriedFrom = last.day;
            }
          }
        }
      }
      if (!throughDay && missing && bookObserved) break;
    }
    if (!missing && !fresh) {
      if (firstValuation && day >= firstValuation) values.push({ day, amount: null, missingAll: true, unobserved: true });
      return;
    }
    if (verifiedCryptoBasis(historyBasis) &&
        roster.some(member => isBookMemberOnDay(member, day) && !byId?.get(member.sourceId)?.historyBasis)) {
      historyBasis = "observed";
    }
    if (!missing) values.push({ day, ...(marketClose && { marketClose }), amount: decimalAdd(...amounts), ...(syncedAt && { syncedAt }),
      ...(historyBasis && { historyBasis }) });
    else values.push({
      day, amount: null, ...(marketClose && { marketClose }),
      ...(throughDay && amounts.length === fresh + missing && { estimate: decimalAdd(...amounts),
        ...(hasEstimated ? { historyBasis: "estimated" as const } : carriedFrom && { estimateFromDay: carriedFrom }) }),
      ...(!bookObserved && { unobserved: true }),
      ...(throughDay && !fresh && { missingAll: true }),
    });
  }
  if (throughDay) {
    let firstDay = firstValuation;
    for (const day of observed.keys()) if (!firstDay || day < firstDay) firstDay = day;
    for (const day of rangeDays("all", throughDay, firstDay)) collect(day, observed.get(day));
  } else {
    for (const [day, byId] of observed) {
      collect(day, byId);
      daily.delete(day);
    }
    for (const day of daily.keys()) collect(day);
  }
  return values;
}

type BookInput = {
  state: BookViewState;
  bookId: InvestmentBookId;
  sources: BookSource[];
  automaticValues: ReturnType<typeof automaticBookValues>;
  manualRecords: ManualAssetRecord[];
  currentDay: string;
};

function liveBookAmount(book: typeof INVESTMENT_BOOKS[number], sourceIds: string[], sources: BookSource[]) {
  if (!sourceIds.length) return null;
  const ids = new Set(sourceIds);
  const included = sources.filter(source => ids.has(source.id));
  if (included.length !== sourceIds.length) return null;
  const valuation = buildTotalValuation(included, book.currency, "source", sources);
  return valuation.incomplete || valuation.expiredCount ? null : valuation.amount;
}

function compareBookTotals(day: string, historicalTotal: string, automaticTotal: string | null) {
  if (automaticTotal === null || decimalToFixed(automaticTotal, 2) === decimalToFixed(historicalTotal, 2)) return null;
  return { day, historicalTotal, automaticTotal, difference: decimalSubtract(automaticTotal, historicalTotal) };
}

function bookLedger(input: BookInput, mode: "ledger" | "summary") {
  const { currentDay } = input;
  const book = investmentBook(input.bookId);
  const members = input.state.members.filter(member => member.bookId === book.id);
  const records = activeBookRecords(input.state, book.id).filter(row => row.day <= currentDay && isBookRecordInScope(row, members));
  const historyThrough = input.state.historyThroughDay[book.id];
  const acceptsAutomatic = (day: string) => book.id === "crypto" || !historyThrough || day > historyThrough;
  let readySourceIds: string[] = [];
  let liveAt: string | undefined;
  const manualIds = new Set(input.sources.filter(source => source.kind === "manual").map(source => source.id));
  const manualOnly = (day: string) => members.every(member =>
    !isBookMemberOnDay(member, day) || manualIds.has(member.sourceId));
  const needsToday = (book.automatic || !manualOnly(currentDay)) && !input.automaticValues.some(row => row.day === currentDay && !row.unobserved);
  if (needsToday) {
    const todayMembers = members.filter(member => isBookMemberOnDay(member, currentDay));
    const sources = todayMembers.map(member => input.sources.find(source => source.id === member.sourceId));
    const ready = todayMembers.length > 0 && todayMembers.every(member => member.confirmed) && sources.every(source => source &&
      sourceBookId(source) === book.id && hasCurrentAssetBalance(source, currentDay));
    if (ready) {
      readySourceIds = todayMembers.map(member => member.sourceId);
      for (const source of sources) {
        if (source && (!liveAt || compareObservationTimes(source.snapshot.syncedAt, liveAt) > 0)) liveAt = source.snapshot.syncedAt;
      }
    }
  }
  const explicit = new Map<string, BookRecord>();
  const providers = new Map<string, BookRecord>();
  let firstStoredValuation: string | undefined;
  for (const row of records) {
    if (row.kind !== "valuation") continue;
    if (!firstStoredValuation || row.day < firstStoredValuation) firstStoredValuation = row.day;
    if (row.origin === "provider") providers.set(row.day, row);
    else if (!(book.automatic && row.origin === "import" && historyThrough && row.day > historyThrough)) explicit.set(row.day, row);
  }
  let historyComparison: ReturnType<typeof compareBookTotals> = null;
  let compareToday: string | null = null;
  if (mode === "ledger" && historyThrough && explicit.size) {
    const recordsById = new Map(input.state.records.map(row => [row.id, row]));
    const automaticValues = new Map(input.automaticValues.map(row => [row.day, row.amount]));
    for (const row of explicit.values()) {
      if (row.day > historyThrough || (historyComparison && row.day < historyComparison.day)) continue;
      let original = row;
      while (original.replacesId) original = recordsById.get(original.replacesId)!;
      if (original.origin !== "import") continue;
      const provider = providers.get(row.day);
      if (!provider && row.day === currentDay && readySourceIds.length) compareToday = row.amount;
      else historyComparison = compareBookTotals(row.day, row.amount, provider?.amount ?? automaticValues.get(row.day) ?? null) ?? historyComparison;
    }
  }
  const todayRecord = explicit.get(currentDay);
  const liveSourceIds = !providers.has(currentDay) &&
    (todayRecord ? todayRecord.valuationSource === "automatic" : acceptsAutomatic(currentDay)) ? readySourceIds : [];
  const opening = records.find(row => row.kind === "opening");
  const scopeChanges = effectiveScopeChanges(input.state.scopeChanges, members, book.id, opening?.day, records);
  const firstExit = scopeChanges.filter(row => row.reason === "exit" || row.reason === "removed")
    .map(row => row.day).sort()[0];
  function project(amount: string | null) {
    const totals = new Map<string, BookValuation>();
    function setAutomatic(day: string, amount: string, at?: string, record?: BookRecord, historyBasis?: CryptoBasis) {
      const basis = historyBasis === "observed" ? "来源历史与已有记录" : historyBasis ? cryptoBasisLabel[historyBasis]
        : record ? "长桥每日资产" : "自动同步";
      totals.set(day, { day, amount, automatic: { amount, at, ...(historyBasis && { historyBasis }) }, record,
        basis, assetAction: "修改" });
    }
    const closes = new Map<string, "official" | "pending">();
    for (const { day, amount, estimate, estimateFromDay, missingAll, syncedAt, historyBasis, marketClose } of input.automaticValues) {
      if (day > currentDay || (!book.automatic && manualOnly(day) && amount === null)) continue;
      if (marketClose) closes.set(day, marketClose);
      const historyGap = marketClose !== "official" && !acceptsAutomatic(day) && !explicit.has(day);
      if (historyGap && (mode === "summary" || !firstStoredValuation || day < firstStoredValuation)) continue;
      if (amount !== null && !historyGap) setAutomatic(day, amount, syncedAt, undefined, historyBasis);
      else {
        const reference = amount ?? estimate;
        const basis = amount !== null ? "导入历史缺失，参考自动同步金额"
          : historyBasis === "estimated" ? "含来源估算，仅供参考"
          : estimate === undefined ? "数据不完整"
          : missingAll ? "数据不完整，沿用上次金额" : "数据不完整，部分沿用上次金额";
        const referenceDay = amount !== null ? day : estimateFromDay;
        totals.set(day, { day, amount: null, basis, assetAction: "补录",
          ...(reference !== undefined && { estimate: reference }), ...(referenceDay && { estimateFromDay: referenceDay }) });
      }
    }
    if (needsToday && (acceptsAutomatic(currentDay) || todayRecord)) {
      if (amount !== null) setAutomatic(currentDay, amount, liveAt);
      else if (!totals.has(currentDay)) {
        totals.set(currentDay, { day: currentDay, amount, basis: "数据不完整", assetAction: "补录" });
      }
    }
    for (const row of providers.values()) {
      if (closes.get(row.day) !== "official") setAutomatic(row.day, row.amount, row.recordedAt, row);
    }
    if (manualIds.size) {
      const manual = manualBookValuations(members, book.currency, input.manualRecords);
      for (const day of new Set([...manual.days, ...scopeChanges.map(row => row.day)])) {
        if (day > currentDay || !manualOnly(day)) continue;
        const balance = manual.on(day)?.amount ?? null;
        if (totals.get(day)?.amount != null && (balance === null || book.automatic)) continue;
        totals.set(day, { day, amount: balance, basis: balance === null ? "数据不完整" : "手动资产金额",
          assetAction: balance === null ? "补录" : "更新资产" });
      }
    }
    // 只有明确退出最后一个来源才是空组合。失联、漏采和未核对都不能按零计价。
    for (const day of new Set([currentDay, ...scopeChanges.map(row => row.day)])) {
      if (day <= currentDay && firstExit && firstExit <= day &&
          members.every(member => member.confirmed && !isBookMemberOnDay(member, day))) {
        totals.set(day, { day, amount: "0", basis: "未纳入来源" });
      }
    }
    for (const record of explicit.values()) {
      const { day } = record;
      const synced = totals.get(day);
      if (record.valuationSource === "automatic" && !synced?.automatic && members.some(member =>
          (member.categoryStart && member.fromDay === day) || (member.categoryEnd && member.toDay === day))) {
        // 切换后选用账户估值的记录不能回退到原范围的整账金额。
        totals.set(day, { ...synced, day, amount: synced?.amount ?? null, record,
          basis: synced?.basis ?? "分类变更后待估值", assetAction: "修改" });
        continue;
      }
      const basis = synced?.automatic?.historyBasis;
      const verified = book.id === "crypto" && verifiedCryptoBasis(basis);
      if ((verified || (record.origin === "import" && closes.get(day) === "official") || record.valuationSource === "automatic") && synced?.automatic) {
        synced.record = record;
      } else {
        const basis = record.origin === "import" ? "导入历史总额" : "手动记录";
        totals.set(day, { day, amount: record.amount, record, basis, usesBookTotal: true,
          ...(book.automatic && { automatic: synced?.automatic, assetAction: "修改" }) });
      }
    }
    for (const [day, status] of closes) {
      const value = totals.get(day);
      if (value && !(value.usesBookTotal && value.record?.origin === "manual")) {
        value.basis = status === "official" ? "长桥正式收盘" : value.basis + " · 待结算";
      }
    }
    if (mode === "ledger" && (explicit.size || providers.size) && book.automatic) {
      const carryLimit = createBookCarryLimit(members, scopeChanges);
      let lastRecord: BookValuation | undefined;
      for (const { day, missingAll } of input.automaticValues) {
        if (day > currentDay) continue;
        const row = totals.get(day);
        const prior = lastRecord;
        const until = prior && carryLimit(prior.day);
        const partial = row && !missingAll;
        if (prior?.amount != null && row?.amount == null && (!partial || row.estimate === undefined) &&
            (!until || day < until)) {
          const basis = partial ? `数据不完整，沿用 ${prior.day} 整账金额` : "数据不完整，沿用上次金额";
          totals.set(day, { day, amount: null, estimate: prior.amount, estimateFromDay: prior.day, basis, assetAction: "补录" });
        } else {
          lastRecord = row?.record ? row : undefined;
        }
      }
    }
    return { book, members, opening, records, scopeChanges, valuations: [...totals.values()], historyComparison };
  }
  const snapshot = mode === "ledger" ? liveBookAmount(book, readySourceIds, input.sources) : null;
  const quoteSourceIds = mode === "ledger" ? readySourceIds : liveSourceIds;
  function resolveAmount(amount: string | null) {
    return {
      amount,
      historyComparison: compareToday === null ? historyComparison
        : compareBookTotals(currentDay, compareToday, amount) ?? historyComparison,
    };
  }
  const initial = resolveAmount(snapshot);
  return {
    project, liveSourceIds, initial,
    resolve(sources: BookSource[]) {
      if (!quoteSourceIds.length || sources === input.sources || !sources.some((source, i) =>
        source !== input.sources[i] && quoteSourceIds.includes(source.id))) return initial;
      const amount = liveBookAmount(book, quoteSourceIds, sources);
      return amount === snapshot ? initial : resolveAmount(amount);
    },
  };
}

export function prepareInvestmentBook(input: BookInput) {
  const { project, resolve, initial } = bookLedger(input, "ledger");
  // 同一份工作台数据只有当日估值可随报价改变。缺价、手工覆盖和正式收盘仍由 project 判定。
  const base = project(initial.amount);
  const funding = bookFunding(base, input.state.unassignedLegacyIds.length > 0);
  const history = analyzeBookLedger(base, input.state, funding);
  function analyze(amount: string | null) {
    if (amount === initial.amount) return history;
    return analyzeBookLedger(project(amount), input.state, funding, history.points);
  }
  return { resolve, analyze };
}

export function projectInvestmentBook(input: BookInput) {
  const { project, initial } = bookLedger(input, "ledger");
  return { ...project(initial.amount), historyComparison: initial.historyComparison };
}

type Ledger = ReturnType<typeof projectInvestmentBook>;

function bookFunding({ opening, records, book, scopeChanges }: Ledger, unresolved: boolean) {
  const firstPendingFXDay = firstUnconvertedFundingDay(records, book.currency);
  const fundingMissingReason = unresolved ? "旧资金记录尚有未确认归属，收益暂停计算，避免漏算或重复。" :
      firstPendingFXDay ? `结单资金缺少参考汇率，已保留原币金额。从 ${firstPendingFXDay} 起暂停计算美元本金、盈亏及收益率。` :
      !opening ? "历史本金待补齐。请导入历史，或填写起点日期、期初本金及之后的入金出金。" : null;
  const assetMissingReason = "资产数据尚未完整。请检查来源同步、计价汇率和账本来源范围。";
  const pointAt = opening && !unresolved
    ? createInvestmentPointCalculator({ day: opening.day, amount: decimalAdd(opening.amount) }, records, scopeChanges)
    : null;
  return {
    firstPendingFXDay,
    fundingMissingReason,
    missingReason(point: Pick<BookPoint, "day" | "total"> | null | undefined) {
      if (fundingMissingReason) return fundingMissingReason;
      if (point && scopeChanges.some(row => row.reason === "removed" && row.erasedFrom &&
          point.day >= row.erasedFrom && point.day < row.day)) return "已删除来源的历史估值无法核对。";
      if (point && scopeChanges.some(row => row.reason === "join" && row.needsFundingReview && row.day <= point.day)) {
        return "入金与来源纳入是否为同一笔待核对，请在管理记录中更正入金。";
      }
      if (point && scopeChanges.some(row => row.amount === null && row.day <= point.day)) {
        return "范围变更缺少估值，请更新来源或核对纳入日期。";
      }
      if (point?.total == null) return assetMissingReason;
      return opening && point.day < opening.day
        ? `最近估值早于期初本金日 ${opening.day}。请补录该日或之后的资产金额以计算收益。`
        : null;
    },
    point(day: string, amount: string | null) {
      return pointAt && (!firstPendingFXDay || day < firstPendingFXDay)
        ? pointAt(day, amount)
        : { day, total: amount, netInvestment: null, profit: null, returnRatio: null };
    },
  };
}

export function prepareBookSummary(input: BookInput) {
  const { project, liveSourceIds } = bookLedger(input, "summary");
  const ledger = project(null);
  const funding = bookFunding(ledger, input.state.unassignedLegacyIds.length > 0);
  let latest: BookValuation | undefined;
  let valued: BookValuation | undefined;
  for (const value of ledger.valuations) {
    if (!latest || value.day > latest.day) latest = value;
    if (value.amount !== null && (!valued || value.day > valued.day)) valued = value;
  }
  const endpoint = valued ?? latest;
  const summary = endpoint && funding.point(endpoint.day, endpoint.amount);
  const live = liveSourceIds.length ? {
    sourceIds: liveSourceIds,
    day: input.currentDay,
    netInvestment: funding.point(input.currentDay, null).netInvestment,
    adjustment: indexScopeChanges(ledger.scopeChanges, ledger.opening?.day ?? input.currentDay)(input.currentDay)?.net ?? null,
    missingReason: funding.fundingMissingReason,
  } : null;
  return { book: ledger.book, live, summary, summaryMissingReason: funding.missingReason(summary) };
}

export function resolveBookSummary(input: ReturnType<typeof prepareBookSummary>, sources: BookSource[]) {
  const { book, live } = input;
  const total = live && liveBookAmount(book, live.sourceIds, sources);
  if (!live || total === null) return input;
  const { day, netInvestment } = live;
  const profit = investmentGain(total, netInvestment, live.adjustment);
  return { book, summary: { day, netInvestment, total, profit }, summaryMissingReason: live.missingReason };
}

export function analyzeInvestmentBook(input: BookInput) {
  return analyzeBookLedger(projectInvestmentBook(input), input.state);
}

function analyzeBookLedger(
  ledger: Ledger,
  state: BookViewState,
  funding = bookFunding(ledger, state.unassignedLegacyIds.length > 0),
  history?: (Pick<BookPoint, "day" | "total" | "netInvestment" | "basis"> &
    Pick<BookValuation, "estimate" | "estimateFromDay">)[],
) {
  const { book, members, opening, records, scopeChanges, valuations, historyComparison } = ledger;
  const firstRecordDay = records.reduce<string | null>((day, row) =>
    day === null || row.day < day ? row.day : day, null);
  valuations.sort((a, b) => a.day.localeCompare(b.day));
  const firstAssetPointDay = valuations[0]?.day ?? null;
  const firstTrendDay = firstRecordDay && firstAssetPointDay
    ? (firstRecordDay < firstAssetPointDay ? firstRecordDay : firstAssetPointDay)
    : firstRecordDay ?? firstAssetPointDay;
  // 历史点是区间计算的输入。仅为当前值和摘要计算自期初以来的累计盈亏与收益率。
  const points = valuations.map(({ day, amount, basis, estimate, estimateFromDay }, index) => {
    const prior = history?.[index];
    if (prior?.day === day && prior.total === amount && prior.basis === basis &&
      prior.estimate === estimate && prior.estimateFromDay === estimateFromDay) return prior;
    return {
      day, total: amount, netInvestment: funding.point(day, null).netInvestment,
      basis, ...(estimate !== undefined && { estimate }), ...(estimateFromDay && { estimateFromDay }),
    };
  });
  function cumulative(point: typeof points[number] | undefined) {
    return point ? { ...point, ...funding.point(point.day, point.total) } : null;
  }
  const current = cumulative(points.at(-1));
  const firstValuationDay = points.find(point => point.total !== null)?.day;
  const until = funding.firstPendingFXDay && (!firstValuationDay || funding.firstPendingFXDay < firstValuationDay)
    ? funding.firstPendingFXDay : firstValuationDay;
  const fundingProjection = opening && !state.unassignedLegacyIds.length && (!until || opening.day < until)
    ? { from: opening.day, until } : null;
  // 摘要可以回看最近实际估值，当前值和区间端点仍严格取当天。
  const summary = current?.total == null
    ? cumulative(points.findLast(point => point.total !== null)) ?? current
    : current;
  return {
    book, opening, records, members, scopeChanges, valuations, points, current, summary,
    firstRecordDay, firstAssetPointDay, firstTrendDay, historyComparison,
    fundingMissingReason: funding.fundingMissingReason,
    firstValuationDay, fundingProjection,
    missingReason: funding.missingReason(current),
    summaryMissingReason: funding.missingReason(summary),
  };
}

/** 单一手工来源可复用本账生效资产历史；多来源整账总额不能分摊到单个账户。 */
export function manualSourceBookAssetHistory({ state, source, currentDay }: {
  state: Pick<BookViewState, "members" | "records">;
  source: SourceBookIdentity & { id: string };
  currentDay: string;
}) {
  if (source.kind !== "manual" || sourceBookId(source) !== "a-shares") return null;
  const members = state.members.filter(member => member.bookId === "a-shares");
  const [member] = members;
  if (members.length !== 1 || member.sourceId !== source.id || !member.confirmed) return null;
  const currency = investmentBook(member.bookId).currency;
  const records = activeBookRecords(state, member.bookId).filter(row =>
    row.kind === "valuation" && row.day <= currentDay && isBookMemberOnDay(member, row.day))
    .map(({ day, amount }) => ({ day, amount, currency }));
  if (!records.length) return null;
  const firstDay = records.reduce((first, row) => row.day < first ? row.day : first, records[0].day);
  return { currency, records, firstDay, until: member.toDay };
}
