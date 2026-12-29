import { isCalendarDay, isIsoInstant } from "@/shared/guards";
import { decimalAdd, decimalCompare, decimalSubtract } from "@/domain/decimal";
import { shanghaiDay } from "@/domain/daily-asset-snapshots";
import { buildTotalValuation, type ValuationSource } from "@/domain/valuation";
import { isFundingBeforeOpening, type SourceInvestmentRecord } from "@/domain/source-investment-records";
import type { DailyAssetTrendObservation } from "@/domain/asset-history";
import { createInvestmentPointCalculator, signedFundingAmount, type InvestmentCashflowCurrency } from "@/domain/investment-cashflows";
import type { ManualAssetRecord } from "@/domain/manual-asset-records";

export interface SourceInvestmentHistory {
  sourceId: string;
  sourceLabel: string;
  provider: string;
  accountId: string;
  accountName: string;
  currency: InvestmentCashflowCurrency;
  openingInvestment: { day: string; amount: string };
  openingBasis: string;
  records: Array<{ id: string; day: string; kind: "valuation" | "deposit" | "withdrawal"; amount: string }>;
  importedAt: string;
  reconciliation: { asOf: string; netInvestment: string; total: string; profit: string };
}

export interface SourceInvestmentPoint {
  day: string;
  total: string | null;
  netInvestment: string | null;
  profit: string | null;
  returnRatio: string | null;
}

export class InvalidSourceInvestmentHistoryError extends Error {}

/** sourceId 指向本地来源或独立整账。外部账本的账户编号只在其平台内有意义，名称保留导入时的原值。 */
export function assertHistoryAccountBindings(histories: readonly SourceInvestmentHistory[]): void {
  const bySource = new Map<string, SourceInvestmentHistory>();
  const byAccount = new Map<string, string>();
  for (const history of histories) {
    const { sourceId, provider, accountId, currency } = history;
    const account = JSON.stringify([provider, accountId]);
    const source = byAccount.get(account);
    if (source !== undefined && source !== sourceId) {
      throw new InvalidSourceInvestmentHistoryError("导入目标来源身份不匹配，同一外部账户的历史不能归属多个来源");
    }
    const previous = bySource.get(sourceId);
    if (previous && (previous.provider !== provider || previous.accountId !== accountId || previous.currency !== currency)) {
      throw new InvalidSourceInvestmentHistoryError("导入账户与已有历史不一致，请核对平台、账户和币种");
    }
    bySource.set(sourceId, history);
    byAccount.set(account, sourceId);
  }
}

/** 仅在同一绑定下比较原始事实，允许追加记录和等值金额的不同小数位数。 */
export function preservesHistoryRecords(original: SourceInvestmentHistory, incoming: SourceInvestmentHistory): boolean {
  if (original.openingInvestment.day !== incoming.openingInvestment.day ||
      decimalCompare(original.openingInvestment.amount, incoming.openingInvestment.amount) !== 0) return false;
  const records = new Map(incoming.records.map(row => [row.id, row]));
  return original.records.every(row => {
    const next = records.get(row.id);
    return next && next.day === row.day && next.kind === row.kind && decimalCompare(next.amount, row.amount) === 0;
  });
}

function assertDay(day: unknown): asserts day is string {
  if (!isCalendarDay(day)) throw new InvalidSourceInvestmentHistoryError("来源历史日期无效");
}
function assertAmount(amount: unknown, signed = false): asserts amount is string {
  if (typeof amount !== "string" || !(signed ? /^-?\d{1,18}(\.\d{1,8})?$/ : /^\d{1,18}(\.\d{1,8})?$/).test(amount)) {
    throw new InvalidSourceInvestmentHistoryError("来源历史金额无效");
  }
}
function text(value: unknown): string {
  if (typeof value !== "string" || !value.trim() || value.length > 500) throw new InvalidSourceInvestmentHistoryError("来源历史身份无效");
  return value;
}
function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new InvalidSourceInvestmentHistoryError("来源历史格式无效");
  return value as Record<string, unknown>;
}

/** 导入是独立账户事实；不自动创建组合资金进出，也不补造历史汇率或组合快照。 */
export function parseSourceInvestmentHistory(value: unknown): SourceInvestmentHistory {
  const raw = object(value);
  if (typeof raw.provider !== "string" || !raw.provider.trim() || raw.provider.length > 500) throw new InvalidSourceInvestmentHistoryError("来源历史平台无效");
  if (raw.currency !== "CNY" && raw.currency !== "USD" && raw.currency !== "HKD") throw new InvalidSourceInvestmentHistoryError("来源历史币种无效");
  const opening = object(raw.openingInvestment);
  const openingDay = opening.day;
  assertDay(openingDay); assertAmount(opening.amount);
  if (!Array.isArray(raw.records) || raw.records.length === 0) throw new InvalidSourceInvestmentHistoryError("来源历史记录不能为空");
  const ids = new Set<string>(); const valuationDays = new Set<string>();
  const records = raw.records.map<SourceInvestmentHistory["records"][number]>(value => {
    const row = object(value); const id = text(row.id);
    assertDay(row.day); assertAmount(row.amount);
    if (row.kind !== "valuation" && row.kind !== "deposit" && row.kind !== "withdrawal") throw new InvalidSourceInvestmentHistoryError("来源历史操作无效");
    if (ids.has(id) || (row.kind === "valuation" && valuationDays.has(row.day))) throw new InvalidSourceInvestmentHistoryError("来源历史记录重复");
    if (isFundingBeforeOpening({ day: row.day, kind: row.kind }, openingDay)) throw new InvalidSourceInvestmentHistoryError("资金记录早于期初本金日期");
    ids.add(id); if (row.kind === "valuation") valuationDays.add(row.day);
    return { id, day: row.day, amount: row.amount, kind: row.kind };
  }).sort((a, b) => a.day.localeCompare(b.day) || a.id.localeCompare(b.id));
  const reconciliation = object(raw.reconciliation);
  assertDay(reconciliation.asOf); assertAmount(reconciliation.netInvestment, true);
  assertAmount(reconciliation.total); assertAmount(reconciliation.profit, true);
  const importedAt = text(raw.importedAt);
  if (!isIsoInstant(importedAt)) throw new InvalidSourceInvestmentHistoryError("来源历史导入时间无效");
  if (reconciliation.asOf > shanghaiDay(importedAt)) throw new InvalidSourceInvestmentHistoryError("对账截止日不能晚于导入日期");
  const result: SourceInvestmentHistory = {
    sourceId: text(raw.sourceId), sourceLabel: text(raw.sourceLabel), provider: raw.provider,
    accountId: text(raw.accountId), accountName: text(raw.accountName), currency: raw.currency,
    openingInvestment: { day: openingDay, amount: opening.amount }, openingBasis: text(raw.openingBasis),
    records, importedAt,
    reconciliation: { asOf: reconciliation.asOf, netInvestment: reconciliation.netInvestment, total: reconciliation.total, profit: reconciliation.profit },
  };
  const { asOf, netInvestment, total, profit } = result.reconciliation;
  const closing = records.find(row => row.day === asOf && row.kind === "valuation");
  let net = result.openingInvestment.amount;
  for (const row of records) {
    if (row.kind === "deposit" || row.kind === "withdrawal") net = decimalAdd(net, signedFundingAmount(row));
  }
  if (!closing || openingDay > asOf || records.at(-1)!.day > asOf ||
      decimalCompare(net, netInvestment) !== 0 || decimalCompare(closing.amount, total) !== 0 ||
      decimalCompare(decimalSubtract(closing.amount, net), profit) !== 0) {
    throw new InvalidSourceInvestmentHistoryError("来源历史对账不一致");
  }
  return result;
}

/** 累计盈亏与 Modified Dietz 累计资金加权比例；无资产观测的日期不生成收益端点。 */
export function analyzeSourceInvestmentHistory(history: SourceInvestmentHistory, manualRecords: ManualAssetRecord[], asOf: string) {
  return analyzeSourceInvestmentAccount({history, sourceId: history.sourceId, manualRecords, records: [], observations: [], currentDay: asOf});
}

/** Source-scoped facts only. External same-day valuations win; unique local dates survive. */
export function analyzeSourceInvestmentAccount(input: {
  history: SourceInvestmentHistory | null;
  sourceId: string;
  records: SourceInvestmentRecord[];
  manualRecords: ManualAssetRecord[];
  observations: DailyAssetTrendObservation[];
  currentDay: string;
  source?: ValuationSource;
}) {
  const history = input.history?.sourceId === input.sourceId ? input.history : null;
  const records = input.records.filter(record => record.sourceId === input.sourceId && record.day <= input.currentDay);
  const opening = history?.openingInvestment ?? records.find(record => record.kind === "opening");
  const currency = history?.currency ?? records.find(record => record.kind === "opening")?.currency ?? null;
  const unavailable = (missingReason: string) => ({points: [] as SourceInvestmentPoint[], current: null, currency, opening, missingReason});
  if (!opening || !currency) return unavailable("尚未记录本账户的期初本金和完整投入、取出，无法计算收益。");
  if (records.some(record => record.currency !== currency)) return unavailable("本账户资金记录币种不一致，无法计算收益。");
  const values = new Map<string, string | null>();
  for (const observation of input.observations) {
    const source = observation.sources.find(source => source.sourceId === input.sourceId);
    if (source) values.set(observation.day, source.complete && (source.status ?? "complete") === "complete" ? source.total[currency] ?? null : null);
  }
  if (input.source?.id === input.sourceId && input.source.snapshot.total.currency === currency) {
    const day = shanghaiDay(input.source.snapshot.syncedAt);
    // A live value is an endpoint for today, never a backfill of earlier dates.
    if (day === input.currentDay) {
      const valuation = buildTotalValuation([input.source], currency, "source");
      values.set(day, valuation.incomplete ? null : valuation.amount);
    }
  }
  for (const record of input.manualRecords) if (record.sourceId === input.sourceId) {
    values.set(record.day, record.currency === currency ? record.amount : null);
  }
  for (const record of records) if (record.kind === "valuation") values.set(record.day, record.amount);
  for (const record of history?.records ?? []) if (record.kind === "valuation") values.set(record.day, record.amount);
  const pointAt = createInvestmentPointCalculator(opening, [...(history?.records ?? []), ...records]);
  const points: SourceInvestmentPoint[] = [...values.entries()]
    .filter(([day]) => day <= input.currentDay)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([day, total]) => pointAt(day, total));
  return { points, current: points.at(-1) ?? null, currency, opening, missingReason: points.length ? null : "已有本金记录，等待本账户的资产金额记录或刷新。" };
}
