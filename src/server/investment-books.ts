import { projectSourceHistory } from "@/domain/source-history-projection";
import {
  activeBookRecords, automaticBookValues, projectInvestmentBook, bookHistoryPrefix, prepareBookHistoryImport, createManualBookBalance, investmentBook, migrateInvestmentBooks, sourceBookId,
  changesBookRecord, dailyAssetRecordId, isBookRecordInScope, keepsAutomaticValuation, legacyCashflowReview, legacyFundingKind,
  bookValuationMoveIssue, linkedFundingRecordIds, manualBookValuations, validateBookLegacyCoverage, validateInvestmentBookState,
  type BookMemberSource, type BookSource, type BookRecord, type BookValuationConflict, type InvestmentBookId, type InvestmentBookState,
  type BookMemberChange, type ManualAssetWrite,
} from "@/domain/investment-books";
import { matchesJoin } from "@/domain/valuation-scope";
import { changeMemberScope, changeWalletScope, reconcileManualScope, removeScopeSource, resolveScopeValues } from "./valuation-scope";
import type { EvmPreferences } from "@/domain/evm-token-preferences";
import { isBookMemberOnDay, isSourceEnrollment, type SourceEnrollment, type BookMember } from "@/domain/source-investment-book";
import type { ManualAssetClass } from "@/domain/assets";
import { isCalendarDay, isIsoInstant } from "@/shared/guards";
import { createHash, randomUUID } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { manualAssetRecordChange, parseManualAssetRecordInput, type ManualAssetRecord, type ManualAssetRecordInput } from "@/domain/manual-asset-records";
import { parseSourceInvestmentRecordInput } from "@/domain/source-investment-records";
import { decimalCompare } from "@/domain/decimal";
import { shanghaiDay } from "@/domain/daily-asset-snapshots";
import type { DailyAssetTrendObservation, InvestmentCashflow } from "@/server/ports";
import { cryptoHistoryMembers, needsCryptoHistoryStart } from "@/domain/crypto-history";
import type { ImportedAssetSourceHistoryObservation } from "@/domain/asset-history";
import { scopeAssetObservations } from "@/domain/total-asset-trend";
import { assertHistoryAccountBindings, type SourceInvestmentHistory } from "@/domain/source-investment-history";
import type { SourceInvestmentRecord } from "@/domain/source-investment-records";
import { InvestmentBookCommandError, parseInvestmentBookCommandInput, requireValuationChoices } from "@/server/investment-book-errors";

export interface InvestmentBookStateStore {
  read(): InvestmentBookState | undefined;
  write(state: InvestmentBookState): void;
}

export interface InvestmentBookFacts {
  listBookMemberSourcesSync(): BookMemberSource[];
  listSourcesSync(): BookSource[];
  listSourceInvestmentHistories(): SourceInvestmentHistory[];
  listSourceInvestmentRecordsSync(): SourceInvestmentRecord[];
  listInvestmentCashflowsSync(): InvestmentCashflow[];
  listManualAssetRecordsSync(): ManualAssetRecord[];
  manualRecord(sourceId: string, day: string): ManualAssetRecord | undefined;
  listImportedSourceHistoryObservationsSync(): ImportedAssetSourceHistoryObservation[];
  listDailyAssetTrendObservationsSync(day?: string | readonly string[]): DailyAssetTrendObservation[];
}

function valuationConflict(
  bookId: InvestmentBookId, day: string, existingAmount: string, incomingAmount: string,
  existingLabel: string, incomingLabel: string, evidence: unknown,
): BookValuationConflict {
  return {
    key: createHash("sha256").update(JSON.stringify([bookId, day, existingAmount, incomingAmount, evidence])).digest("hex"),
    day, currency: investmentBook(bookId).currency,
    existingAmount, incomingAmount, existingLabel, incomingLabel,
  };
}

function reconcileMember(
  state: InvestmentBookState, member: BookMember | undefined,
  sourceId: string, bookId: InvestmentBookId | null, capturedAt: string,
) {
  if (!member && bookId) {
    state.members.push({ bookId, sourceId, fromDay: shanghaiDay(capturedAt), toDay: null, confirmed: false });
    return true;
  }
  if (member?.confirmed && member.toDay === null && member.bookId !== bookId) {
    member.confirmed = false;
    return true;
  }
  return false;
}

/** SQLite 与内存适配器共用同一套账本迁移、校验和更正规则。 */
export class InvestmentBookLedger {
  constructor(private readonly store: InvestmentBookStateStore, private readonly readModel: InvestmentBookFacts) {}

  stored(): InvestmentBookState | undefined {
    return this.store.read();
  }

  readIfUnchanged(): InvestmentBookState | undefined {
    const state = this.stored();
    if (!state || this.reconcileStored(state, this.readModel.listBookMemberSourcesSync())) return undefined;
    return state;
  }

  read(): InvestmentBookState {
    return this.readWithSources().state;
  }

  preview(): InvestmentBookState {
    return this.readWithSources(false).state;
  }

  private legacyFacts() {
    return {
      histories: this.readModel.listSourceInvestmentHistories(),
      sourceRecords: this.readModel.listSourceInvestmentRecordsSync(),
      cashflows: this.readModel.listInvestmentCashflowsSync(),
    };
  }

  registerSource(source: BookSource, capturedAt: string, enrollment?: SourceEnrollment): void {
    const bookId = sourceBookId(source);
    if (enrollment) {
      if (!isSourceEnrollment(enrollment, shanghaiDay(capturedAt)) || enrollment.bookId !== bookId) {
        throw new InvestmentBookCommandError("收益归属已变化，请重新核对账本与纳入日期");
      }
      // 只在新建来源的事务里确认。重新授权和已存在的账户都沿用原有历史范围。
      const state = this.read();
      if (state.members.some(row => row.sourceId === source.id)) {
        throw new InvestmentBookCommandError("该来源已有账本范围，请在来源设置中核对");
      }
      const member = { sourceId: source.id, bookId, fromDay: enrollment.fromDay, toDay: null, confirmed: true };
      state.members.push(member);
      changeMemberScope(state, this.readModel, member, undefined, source, shanghaiDay(capturedAt));
      this.writeCommand(state);
    } else if (bookId) this.prepareMembership(source, bookId, capturedAt);
  }

  assignBook(source: BookSource, bookId: InvestmentBookId | null, today: string) {
    if (sourceBookId(source) === bookId) return;
    const sourceId = source.id;
    if (!this.stored() && !sourceBookId(source) && bookId) {
      const legacy = this.legacyFacts();
      if (legacy.histories.some(row => row.sourceId === sourceId) || legacy.sourceRecords.some(row => row.sourceId === sourceId)) {
        const sources = this.readModel.listBookMemberSourcesSync().map(row =>
          row.id === sourceId ? { ...row, investmentBookId: bookId } : row);
        this.writeCommand(migrateInvestmentBooks({ ...legacy, sources }));
        return;
      }
    }
    const state = this.read();
    const current = state.members.findLast(row => row.sourceId === sourceId && row.toDay === null);
    const affected = state.records.filter(row => !row.voidedAt && row.day === today &&
      (row.bookId === current?.bookId || row.bookId === bookId));
    if (affected.some(row => row.kind === "valuation" && row.origin !== "provider" && row.valuationSource !== "automatic")) {
      throw new InvestmentBookCommandError("今天已有整账金额，请先到收益页核对并撤销或改用账户估值，再修改分类。");
    }
    if (current?.fromDay === today && affected.some(row => row.bookId === current.bookId && row.joinSourceId === sourceId)) {
      throw new InvestmentBookCommandError("今天的入金已关联此账户。请先在收益页更正该笔入金的关联，再修改分类。");
    }
    if (current) {
      const previous = { ...current };
      // 切换日只保留最终归属。无依据的旧范围不倒推为已确认的余额。
      if (!current.confirmed) current.fromDay = today;
      current.toDay = today;
      current.categoryEnd = true;
      current.confirmed = true;
      changeMemberScope(state, this.readModel, current, previous, source, today);
    }
    if (bookId) {
      const member: BookMember = { bookId, sourceId, fromDay: today, toDay: null, confirmed: true, categoryStart: true };
      state.members.push(member);
      changeMemberScope(state, this.readModel, member, undefined, source, today);
    }
    this.writeCommand(state);
  }

  classifyManualSource(source: BookMemberSource | undefined, assetClass: ManualAssetClass | null) {
    if (!source) throw new Error("资产来源不存在");
    if (source.kind !== "manual") throw new Error("只有手工资产来源可以设置资产类别");
    const manualAssetClass = assetClass ?? undefined;
    const investmentBookId = sourceBookId({ kind: "manual", manualAssetClass });
    if (investmentBookId !== sourceBookId(source)) {
      this.prepareMembership(source, investmentBookId, source.snapshot.syncedAt);
    }
    return { manualAssetClass, investmentBookId };
  }

  private prepareMembership(source: BookMemberSource, bookId: InvestmentBookId | null, capturedAt: string) {
    let state = this.stored();
    if (!state) {
      const legacy = this.legacyFacts();
      // 有旧账原件的未分类来源须先保存类别，待原件都能归属时再迁移。
      if (!sourceBookId(source) && (legacy.histories.some(row => row.sourceId === source.id) ||
          legacy.sourceRecords.some(row => row.sourceId === source.id))) return;
      state = migrateInvestmentBooks({ sources: this.readModel.listBookMemberSourcesSync(), ...legacy });
    }
    const member = state.members.find(row => row.sourceId === source.id);
    if (reconcileMember(state, member, source.id, bookId, capturedAt)) this.write(state);
  }

  private reconcileStored(state: InvestmentBookState, sources: BookMemberSource[]) {
    const members = new Map(state.members.map(member => [member.sourceId, member]));
    let changed = false;
    for (const source of sources) {
      if (reconcileMember(state, members.get(source.id), source.id, sourceBookId(source), source.snapshot.syncedAt)) changed = true;
    }
    if (reconcileManualScope(state, this.readModel, sources)) changed = true;
    return changed;
  }

  private readWithSources(persist = true) {
    const state = this.stored();
    const sources = this.readModel.listBookMemberSourcesSync();
    if (!state) {
      const migrated = migrateInvestmentBooks({ sources, ...this.legacyFacts() });
      reconcileManualScope(migrated, this.readModel, sources);
      if (persist) this.write(migrated);
      return { state: migrated, sources };
    }
    const changed = this.reconcileStored(state, sources);
    if (changed && persist) this.write(state);
    return { state, sources };
  }

  changeWalletScope(source: BookSource, preferences: EvmPreferences, keys: string[], day: string) {
    const state = this.read();
    changeWalletScope(state, source, preferences, keys, day);
    this.write(state);
  }

  resolveScopeValues(source: BookSource) {
    const state = this.stored();
    if (state && resolveScopeValues(state, this.readModel, source)) this.write(state);
  }

  removeSourceData(sourceId: string, sourceRecordIds?: readonly string[], source?: BookSource): void {
    // 尚未初始化的账本没有需要清理的成员，删除前不能强制迁移未分类的旧原件。
    const state = this.stored();
    if (!state) return;
    const removedSourceRecordKeys = new Set(
      (sourceRecordIds ?? this.readModel.listSourceInvestmentRecordsSync()
        .filter(record => record.sourceId === sourceId)
        .map(record => record.id))
        .map(recordId => `source-record:${recordId}`),
    );
    const historyPrefixes = state.imports
      .filter(history => history.sourceId === sourceId)
      .map(history => `${bookHistoryPrefix(history)}:`);
    const removedRecordIds = new Set(
      state.records
        .filter(record =>
          (record.origin === "import" && historyPrefixes.some(prefix => record.originKey.startsWith(prefix))) ||
          (record.origin === "manual" && removedSourceRecordKeys.has(record.originKey)) ||
          (record.origin === "provider" && record.id === dailyAssetRecordId(sourceId, record.day)),
        )
        .map(record => record.id),
    );
    let addedCorrection = true;
    while (addedCorrection) {
      addedCorrection = false;
      for (const record of state.records) {
        if (record.replacesId && removedRecordIds.has(record.replacesId) && !removedRecordIds.has(record.id)) {
          removedRecordIds.add(record.id);
          addedCorrection = true;
        }
      }
    }
    const hasSourceData = state.members.some(member => member.sourceId === sourceId) ||
      state.imports.some(history => history.sourceId === sourceId) || removedRecordIds.size > 0;
    if (!hasSourceData) return;

    removeScopeSource(state, this.readModel, sourceId, source);
    for (const record of state.records) {
      if (record.joinSourceId === sourceId) {
        record.joinSourceId = null;
        delete record.joinNeedsReview;
      }
    }
    state.members = state.members.filter(member => member.sourceId !== sourceId);
    state.imports = state.imports.filter(history => history.sourceId !== sourceId);
    state.records = state.records.filter(record => !removedRecordIds.has(record.id));
    const removedCashflowIds = state.legacyLinks
      .filter(link => removedRecordIds.has(link.recordId))
      .map(link => link.cashflowId);
    state.legacyLinks = state.legacyLinks.filter(link => !removedRecordIds.has(link.recordId));
    const unassigned = new Set(state.unassignedLegacyIds);
    for (const cashflowId of removedCashflowIds) unassigned.add(cashflowId);
    state.unassignedLegacyIds = [...unassigned];

    const historyThroughDay: InvestmentBookState["historyThroughDay"] = {};
    const recordsById = new Map(state.records.map(row => [row.id, row]));
    for (const history of state.imports) {
      const record = recordsById.get(`${bookHistoryPrefix(history)}:opening`);
      if (!record) continue;
      const current = historyThroughDay[record.bookId];
      if (current === undefined || history.reconciliation.asOf > current) {
        historyThroughDay[record.bookId] = history.reconciliation.asOf;
      }
    }
    state.historyThroughDay = historyThroughDay;
    this.writeCommand(state);
  }
  private validate(state: InvestmentBookState, cashflows: InvestmentCashflow[]) {
    const validated = validateInvestmentBookState(state);
    validateBookLegacyCoverage(validated, cashflows);
    return validated;
  }
  write(state: InvestmentBookState): void {
    this.store.write(this.validate(state, this.readModel.listInvestmentCashflowsSync()));
  }
  private writeCommand(state: InvestmentBookState): void {
    const cashflows = this.readModel.listInvestmentCashflowsSync();
    this.store.write(parseInvestmentBookCommandInput(() => this.validate(state, cashflows)));
  }
  save(bookId: InvestmentBookId, value: unknown, capturedAt: string, choices?: unknown): void {
    this.saveRecord(this.read(), bookId, value, capturedAt, choices);
  }
  private automaticAmounts(state: InvestmentBookState, bookId: InvestmentBookId, days: string[], capturedAt: string) {
    const sources = this.readModel.listSourcesSync();
    const manualRecords = this.readModel.listManualAssetRecordsSync();
    const requested = new Set(days);
    const history = bookId !== "a-shares" ? this.readModel.listImportedSourceHistoryObservationsSync() : [];
    const needsStart = history.length && state.members.some(needsCryptoHistoryStart);
    const observations = this.readModel.listDailyAssetTrendObservationsSync(needsStart ? undefined : days);
    const members = cryptoHistoryMembers(state.members, history, observations);
    const scoped = scopeAssetObservations({ observations: observations.filter(row => requested.has(row.day)),
      currentDay: shanghaiDay(capturedAt), members, sources, manualRecords });
    const settlements = bookId === "us-stocks"
      ? state.records.filter(row => row.origin === "provider" && requested.has(row.day)) : [];
    const ledger = projectInvestmentBook({
      state, bookId, sources, manualRecords, currentDay: shanghaiDay(capturedAt),
      automaticValues: automaticBookValues(bookId, members, scoped, undefined, settlements, bookId !== "a-shares"
        ? projectSourceHistory(scoped, history.filter(row => requested.has(row.day)), "book") : undefined),
    });
    const amounts = new Map<string, string>();
    for (const row of ledger.valuations) if (row.automatic) amounts.set(row.day, row.automatic.amount);
    return amounts;
  }
  private saveRecord(state: InvestmentBookState, bookId: InvestmentBookId, value: unknown, capturedAt: string, choices?: unknown): void {
    const book = parseInvestmentBookCommandInput(() => investmentBook(bookId));
    const input = parseInvestmentBookCommandInput(() => parseSourceInvestmentRecordInput(value, capturedAt));
    if (input.currency !== book.currency) throw new InvestmentBookCommandError(`本账使用 ${book.currency} 记账`);
    const raw = value as Record<string, unknown>;
    if (raw.replacesId !== undefined && (typeof raw.replacesId !== "string" ||
        !raw.replacesId.trim() || raw.replacesId.length > 10000)) throw new InvestmentBookCommandError("待更正记录标识无效");
    const replacedId = raw.replacesId as string | undefined;
    const note = typeof raw.note === "string" ? raw.note.trim() : "";
    if (note.length > 1000) throw new InvestmentBookCommandError("备注过长");
    const { valuationSource, joinSourceId } = raw;
    if (joinSourceId !== undefined && (input.kind !== "deposit" ||
        (joinSourceId !== null && typeof joinSourceId !== "string"))) {
      throw new InvestmentBookCommandError("只有入金可核对纳入来源");
    }
    if (book.automatic && input.kind === "valuation") {
      if (valuationSource !== "manual" && valuationSource !== "automatic")
        throw new InvestmentBookCommandError("请选择当天资产金额的来源");
    } else if (valuationSource !== undefined) throw new InvestmentBookCommandError("这条记录不能选择金额来源");
    const original = state.records.find(row => row.id === input.id);
    if (original && (original.origin !== "manual" || original.bookId !== bookId || original.voidedAt ||
        original.day !== input.day || original.kind !== input.kind || original.amount !== input.amount ||
        original.currency !== input.currency || original.note !== note || original.replacesId !== replacedId ||
        original.valuationSource !== valuationSource || original.joinSourceId !== joinSourceId)) {
      throw new InvestmentBookCommandError("记录已保存，修改请创建更正记录");
    }
    const replaced = replacedId
      ? state.records.find(row => row.id === replacedId && row.bookId === bookId)
      : undefined;
    if (replacedId || raw.previous !== undefined) {
      if (!replaced) throw new InvestmentBookCommandError("待更正记录不存在，请刷新后重新核对。");
      const { voidedAt, ...previous } = replaced;
      if (voidedAt && !original) throw new InvestmentBookCommandError("记录已作废或更正，请刷新后重新核对。");
      if (!isDeepStrictEqual(previous, raw.previous)) {
        throw new InvestmentBookCommandError("待更正记录已变化，请刷新后重新核对。");
      }
    }
    if (original) return;
    if (joinSourceId != null && (!state.members.some(row => row.sourceId === joinSourceId &&
        row.confirmed && row.bookId === bookId && row.fromDay === input.day && isBookMemberOnDay(row, input.day)) ||
        !state.scopeChanges?.some(row => matchesJoin(row, bookId, input.day, input.amount) && row.sourceId === joinSourceId))) {
      throw new InvestmentBookCommandError("关联来源的纳入日期或金额已变化，请重新核对入金");
    }
    let conflict: BookValuationConflict | undefined;
    if (replaced) {
      if (replaced.origin === "provider") throw new InvestmentBookCommandError("不能覆盖自动同步的资产金额");
      if (replaced.kind !== input.kind) throw new InvestmentBookCommandError("更正不能改变记录类型");
      if (input.kind === "valuation" && replaced.day !== input.day) {
        const issue = bookValuationMoveIssue(state.records, replaced, input.day);
        if (issue) throw new InvestmentBookCommandError(issue);
        const members = state.members.filter(member => member.bookId === bookId);
        const total = manualBookValuations(members, book.currency, this.readModel.listManualAssetRecordsSync()).on(input.day);
        if (total && decimalCompare(total.amount, input.amount) !== 0) {
          conflict = valuationConflict(bookId, input.day, total.amount, input.amount,
            "保留当天手工总额，不更正原记录", `将 ${replaced.day} 的记录移至当天`,
            [replaced, input.id, note, total.previous]);
        }
      }
      if (!changesBookRecord(replaced, { ...input, note, valuationSource, joinSourceId })) {
        throw new InvestmentBookCommandError("记录内容没有变化，无需更正。");
      }
    } else if (input.kind === "valuation") {
      if (!book.automatic) throw new InvestmentBookCommandError("请按 A 股账户记录资产金额");
      if (activeBookRecords(state, bookId).some(row => row.kind === "valuation" && row.day === input.day && row.origin !== "provider"))
        throw new InvestmentBookCommandError("当天已有账本金额，请刷新后修改");
    }
    const resolved = requireValuationChoices(conflict ? [conflict] : [], choices);
    if (conflict && resolved.get(conflict.key) === "existing") return;
    if (valuationSource === "automatic" && !keepsAutomaticValuation(replaced, input.day, input.amount) &&
        !this.automaticAmounts(state, bookId, [input.day], capturedAt).has(input.day)) {
      throw new InvestmentBookCommandError("当天没有完整的自动同步金额，请刷新后核对");
    }
    if (replaced) replaced.voidedAt = capturedAt;
    state.records.push({
      ...input, currency: book.currency, bookId, note, recordedAt: capturedAt, origin: "manual",
      originKey: `manual:${input.id}`, ...(replacedId && { replacesId: replacedId }),
      ...(valuationSource !== undefined && { valuationSource }),
      ...(joinSourceId !== undefined && { joinSourceId }),
    });
    this.writeCommand(state);
  }
  /** 只返回需要写入的余额。来源未变化时仍可核对并更正账本总额。 */
  saveAsset({ entry, sourceId, value, previous, capturedAt, choices }: ManualAssetWrite): ManualAssetRecordInput | null {
    const input = parseInvestmentBookCommandInput(() => parseManualAssetRecordInput(value));
    const { state, sources } = this.readWithSources();
    const members = state.members.filter(row => row.bookId === "a-shares");
    const member = members.find(row => row.sourceId === sourceId && isBookMemberOnDay(row, input.day));
    const source = sources.find(row => row.id === sourceId);
    if (source?.kind !== "manual") throw new InvestmentBookCommandError("请选择手工资产来源");
    const current = this.readModel.manualRecord(sourceId, input.day);
    const change = parseInvestmentBookCommandInput(() => manualAssetRecordChange(current, previous, input, shanghaiDay(capturedAt)));
    const included = member?.confirmed && isBookMemberOnDay(member, input.day);
    if (entry === "source" && !included) {
      requireValuationChoices([], choices);
      return change;
    }
    if (!included) {
      throw new InvestmentBookCommandError("所选来源不在当天账本范围内");
    }
    if (entry === "source" && input.currency !== "CNY") {
      requireValuationChoices([], choices);
      return change;
    }
    if (input.currency !== "CNY") throw new InvestmentBookCommandError("A股账本使用 CNY 记账");
    const existing = activeBookRecords(state, "a-shares").find(row => row.kind === "valuation" && row.day === input.day);
    const balance = existing && createManualBookBalance(members, input.currency, this.readModel.listManualAssetRecordsSync())(
      input.day, { sourceId, ...input },
    );
    const conflict = existing && balance && decimalCompare(existing.amount, balance.amount) !== 0
      ? valuationConflict("a-shares", input.day, existing.amount, balance.amount, "账本已有总额", "本次更新后的账本总额",
        [existing, sourceId, input, balance.previous])
      : null;
    const resolved = requireValuationChoices(conflict ? [conflict] : [], choices);
    if (conflict && existing) {
      if (resolved.get(conflict.key) === "existing") return null;
      this.saveRecord(state, "a-shares", {
        id: randomUUID(), replacesId: existing.id, previous: existing, day: input.day, kind: "valuation",
        amount: conflict.incomingAmount, currency: "CNY", note: "按手工来源资产更正",
      }, capturedAt);
    }
    return change;
  }
  void(bookId: InvestmentBookId, id: string, previous: unknown, capturedAt: string): void {
    const state = this.read();
    const row = state.records.find(row => row.id === id && row.bookId === bookId && !row.voidedAt);
    if (!row) throw new InvestmentBookCommandError("记录不存在或已作废");
    if (!isDeepStrictEqual(row, previous) || !isBookRecordInScope(row, state.members)) {
      throw new InvestmentBookCommandError("记录或账本范围已变化，请刷新后重新核对。");
    }
    row.voidedAt = capturedAt;
    this.writeCommand(state);
  }
  import(bookId: InvestmentBookId, value: unknown, capturedAt: string, choices?: unknown): void {
    const { book, history, records } = parseInvestmentBookCommandInput(() => prepareBookHistoryImport(bookId, value));
    if (!isIsoInstant(capturedAt) || Date.parse(history.importedAt) > Date.parse(capturedAt)) throw new InvestmentBookCommandError("不能导入未来记录");
    const state = this.read();
    parseInvestmentBookCommandInput(() => assertHistoryAccountBindings([...state.imports, history]));
    const prefix = bookHistoryPrefix(history);
    const incoming = new Map(records.map(row => [row.id, row]));
    const valuations = new Map<string, BookRecord>();
    for (const row of state.records) {
      if (row.bookId === bookId && row.kind === "valuation" && !row.voidedAt &&
          (row.origin !== "provider" || (!valuations.has(row.day) && isBookRecordInScope(row, state.members)))) valuations.set(row.day, row);
      if (row.origin !== "import" || !row.originKey.startsWith(`${prefix}:`)) continue;
      const next = incoming.get(row.id);
      if (row.bookId !== bookId || !next || next.day !== row.day || next.kind !== row.kind ||
          next.currency !== row.currency || decimalCompare(next.amount, row.amount) !== 0) {
        throw new InvestmentBookCommandError("导入包含历史删除、改写或账本冲突");
      }
      incoming.delete(row.id);
    }
    if (!incoming.size && state.imports.some(old => old.sourceId === history.sourceId &&
      old.records.length === history.records.length && old.openingBasis === history.openingBasis)) {
      requireValuationChoices([], choices);
      return;
    }
    const additions = [...incoming.values()];
    const manualRecords = bookId === "a-shares" ? this.readModel.listManualAssetRecordsSync() : [];
    const members = state.members.filter(member => member.bookId === bookId);
    const manual = manualBookValuations(members, book.currency, manualRecords);
    const incomingValues = additions.filter(row => row.kind === "valuation");
    const autoDays = incomingValues.filter(row => valuations.get(row.day)?.valuationSource === "automatic").map(row => row.day);
    const automatic = autoDays.length ? this.automaticAmounts(state, bookId, autoDays, capturedAt) : null;
    const overlaps = incomingValues.map(row => {
      const current = valuations.get(row.day);
      const balance = current ? null : manual.on(row.day);
      const selected = current?.valuationSource === "automatic" ? automatic?.get(row.day) : undefined;
      const amount = selected ?? current?.amount ?? balance?.amount ?? null;
      const conflict = amount !== null && decimalCompare(amount, row.amount) !== 0
        ? valuationConflict(bookId, row.day, amount, row.amount, current ? "账本已有总额" : "已记录的手工资产总额",
          "本次导入总额", [current ?? balance?.previous, history.sourceId, row.id])
        : null;
      return { row, current, conflict };
    });
    const resolved = requireValuationChoices(overlaps.flatMap(row => row.conflict ? [row.conflict] : []), choices);
    for (const { row, current, conflict } of overlaps) {
      if (current?.origin === "provider") {
        if (conflict && resolved.get(conflict.key) === "existing") {
          // 使用与手动切回自动同步相同的更正链，保留可再次选用的导入金额。
          const id = randomUUID();
          state.records.push({ ...row, id, originKey: `manual:${id}`, origin: "manual", recordedAt: capturedAt,
            replacesId: row.id, valuationSource: "automatic" });
          row.voidedAt = capturedAt;
        }
      } else if (conflict ? resolved.get(conflict.key) === "existing" : current !== undefined) row.voidedAt = capturedAt;
      else if (current) current.voidedAt = capturedAt;
    }
    state.records.push(...additions);
    state.imports.push(history);
    state.historyThroughDay[bookId] = [state.historyThroughDay[bookId] ?? "", history.reconciliation.asOf].sort().at(-1)!;
    this.writeCommand(state);
  }
  confirmMember({ bookId, sourceId, fromDay, toDay, previous }: BookMemberChange, capturedAt: string): void {
    const { state, sources } = this.readWithSources();
    const member = state.members.findLast(row => row.sourceId === sourceId);
    if (member?.bookId !== bookId) throw new InvestmentBookCommandError("账本来源不匹配");
    const keepOpenStart = fromDay === null && member.confirmed && member.fromDay === null;
    if ((!keepOpenStart && !isCalendarDay(fromDay)) || (toDay !== null && !isCalendarDay(toDay))) {
      throw new InvestmentBookCommandError("来源范围日期无效");
    }
    const currentDay = shanghaiDay(capturedAt);
    if ((fromDay && fromDay > currentDay) || (toDay && toDay > currentDay)) throw new InvestmentBookCommandError("来源日期不能晚于今天");
    if (!previous || previous.confirmed !== member.confirmed || previous.fromDay !== member.fromDay || previous.toDay !== member.toDay) {
      throw new InvestmentBookCommandError("来源范围已变化，请刷新页面后重新核对");
    }
    const source = sources.find(row => row.id === sourceId);
    if (toDay === null && (!source || sourceBookId(source) !== member.bookId)) throw new InvestmentBookCommandError("来源已删除或类别已改变，请填写退出日期");
    const prior = { ...member };
    if (fromDay !== member.fromDay) delete member.categoryStart;
    if (toDay !== member.toDay) delete member.categoryEnd;
    member.fromDay = fromDay;
    member.toDay = toDay;
    member.confirmed = true;
    changeMemberScope(
      state,
      this.readModel,
      member,
      prior,
      this.readModel.listSourcesSync().find(row => row.id === sourceId),
      currentDay,
    );
    this.writeCommand(state);
  }
  resolveLegacy(bookId: InvestmentBookId, cashflowId: string, recordId: string | null, previous: unknown): void {
    const state = this.read();
    if (!state.unassignedLegacyIds.includes(cashflowId)) throw new InvestmentBookCommandError("旧资金记录不存在或已确认");
    const flow = this.readModel.listInvestmentCashflowsSync().find(row => row.id === cashflowId);
    if (!flow || flow.currency !== investmentBook(bookId).currency) throw new InvestmentBookCommandError("旧资金币种与账本不一致，请先核对");
    const review = legacyCashflowReview(flow, state, bookId, linkedFundingRecordIds(state));
    if (!isDeepStrictEqual(previous, review)) {
      throw new InvestmentBookCommandError("旧资金或可关联流水已变化，请刷新后重新核对。");
    }
    let row: BookRecord;
    if (recordId !== null) {
      const match = review.candidates.find(row => row.id === recordId);
      if (!match) throw new InvestmentBookCommandError("所选流水不可关联，请重新核对。");
      row = match;
    } else {
      const kind = legacyFundingKind(flow.kind);
      row = { id: `legacy:${flow.id}`, bookId, day: shanghaiDay(flow.occurredAt), kind, amount: flow.amount, currency: investmentBook(bookId).currency, note: flow.note ?? "", origin: "legacy", originKey: `legacy:${flow.id}`, recordedAt: flow.createdAt };
      state.records.push(row);
    }
    state.legacyLinks.push({ cashflowId, recordId: row.id });
    state.unassignedLegacyIds = state.unassignedLegacyIds.filter(id => id !== cashflowId);
    this.writeCommand(state);
  }
}
