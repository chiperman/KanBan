import { isManualAssetSourcePaused } from "@/domain/asset-sources";
import type { AssetSourceSummary } from "@/domain/asset-sources";
import type { ManualAssetClass } from "@/domain/assets";
import { decimalCompare, decimalMultiply } from "@/domain/decimal";
import { isSourceEnrollment, type SourceEnrollment } from "./source-investment-book";
import { isRecord } from "@/shared/guards";

export interface ManualAssetRecordInput {
  /** 按 Asia/Shanghai 解释的自然日，格式 YYYY-MM-DD。 */
  day: string;
  amount: string;
  note?: string;
  currency: "USD" | "CNY" | "HKD";
}

export interface ManualAssetRecord extends ManualAssetRecordInput {
  sourceId: string;
  /** 本次新增或编辑的实际保存时间。 */
  recordedAt: string;
}

/** 单个来源按日期倒序排列。跨区间沿用余额时，只需额外读取这笔记录当天的折算依据。 */
export function manualTrendOpeningDay(records: readonly ManualAssetRecord[], from?: string) {
  if (!from) return undefined;
  const day = records.find(record => record.day <= from)?.day;
  return day === from ? undefined : day;
}

export function createManualRecordLookup<T extends { day: string }>(records: readonly T[]) {
  const byDay = new Map<string, T>();
  for (const record of records) {
    if (!byDay.has(record.day)) byDay.set(record.day, record);
  }
  let days: string[] | undefined;
  return (day: string): T | undefined => {
    const exact = byDay.get(day);
    if (exact) return exact;
    days ??= [...byDay.keys()].sort();
    let lower = 0;
    let upper = days.length;
    while (lower < upper) {
      const middle = Math.floor((lower + upper) / 2);
      if (days[middle] <= day) lower = middle + 1;
      else upper = middle;
    }
    return lower === 0 ? undefined : byDay.get(days[lower - 1]);
  };
}

function manualRecordsBySource(records: readonly ManualAssetRecord[]) {
  const bySource = new Map<string, ManualAssetRecord[]>();
  for (const record of records) {
    const group = bySource.get(record.sourceId);
    if (group) group.push(record);
    else bySource.set(record.sourceId, [record]);
  }
  return bySource;
}

// Only flag an isolated drop between two equal balances in the same currency.
export function balanceReview(records: ManualAssetRecord[]) {
  return records.find((row, i) => {
    const newer = records[i - 1], older = records[i + 1];
    return newer && older && newer.currency === row.currency && older.currency === row.currency &&
      decimalCompare(older.amount, newer.amount) === 0 && decimalCompare(older.amount, "0") > 0 &&
      decimalCompare(row.amount, "0") >= 0 && decimalCompare(decimalMultiply(row.amount, "10"), older.amount) < 0;
  });
}

export function latestBalanceReview(
  sources: readonly Pick<AssetSourceSummary, "id" | "kind">[], records: readonly ManualAssetRecord[],
) {
  const bySource = manualRecordsBySource(records);
  let latest: ManualAssetRecord | undefined;
  for (const source of sources) {
    if (source.kind !== "manual") continue;
    const row = balanceReview(bySource.get(source.id) ?? []);
    if (row && (!latest || row.day > latest.day)) latest = row;
  }
  return latest;
}

export function indexManualRecords(records: readonly ManualAssetRecord[]) {
  const bySource = manualRecordsBySource(records);
  return new Map([...bySource].map(([id, rows]) => [id, createManualRecordLookup(rows)]));
}

export interface CreateManualAssetSourceInput {
  label: string;
  manualAssetClass?: ManualAssetClass;
  enrollment?: SourceEnrollment;
}

export class InvalidManualAssetRecordError extends Error {}

export function assertManualAssetRecordsWritable(source: Parameters<typeof isManualAssetSourcePaused>[0]): void {
  if (isManualAssetSourcePaused(source)) {
    throw new InvalidManualAssetRecordError("手工账户已停用，请在账户设置中恢复后再操作。");
  }
}

export function assertManualRecordCurrent(current: ManualAssetRecord | undefined, previous: unknown) {
  if (!current && previous == null) return;
  if (current && isRecord(previous) &&
      current.sourceId === previous.sourceId && current.day === previous.day &&
      current.recordedAt === previous.recordedAt && current.currency === previous.currency &&
      current.amount === previous.amount && current.note === previous.note) return;
  throw new InvalidManualAssetRecordError("当天的资产记录已变化，请刷新页面后重新核对");
}

export function hasManualAssetRecord(
  source: Pick<AssetSourceSummary, "kind" | "hasManualRecord">,
): boolean {
  return source.kind !== "manual" || source.hasManualRecord !== false;
}

function normalizeLabel(value: unknown): string {
  if (typeof value !== "string") {
    throw new InvalidManualAssetRecordError("资产名称无效");
  }
  const label = value.trim();
  if (label.length === 0) {
    throw new InvalidManualAssetRecordError("请输入资产名称");
  }
  if ([...label].length > 40) {
    throw new InvalidManualAssetRecordError("资产名称不能超过 40 个字符");
  }
  if (/[\u0000-\u001f\u007f]/.test(label)) {
    throw new InvalidManualAssetRecordError("资产名称不能包含控制字符");
  }
  return label;
}

export function parseManualAssetRecordAmount(value: unknown): string {
  if (typeof value !== "string") {
    throw new InvalidManualAssetRecordError("资产总额无效");
  }
  const amount = value.trim();
  if (!/^(?:0|[1-9]\d{0,17})(?:\.\d{1,2})?$/.test(amount)) {
    throw new InvalidManualAssetRecordError("资产总额必须是最多两位小数的非负数");
  }
  return amount;
}

function normalizeCurrency(value: unknown): ManualAssetRecordInput["currency"] {
  if (
    value !== "USD" &&
    value !== "CNY" &&
    value !== "HKD"
  ) {
    throw new InvalidManualAssetRecordError("手工资产仅支持 USD、CNY 或 HKD");
  }
  return value;
}

export function parseManualAssetRecordDay(value: unknown): string {
  if (typeof value !== "string") {
    throw new InvalidManualAssetRecordError("记录日期无效");
  }
  const day = value.trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) {
    throw new InvalidManualAssetRecordError("记录日期必须是 YYYY-MM-DD");
  }
  const date = new Date(`${day}T00:00:00.000Z`);
  if (
    Number.isNaN(date.getTime()) ||
    date.getUTCFullYear() !== Number(day.slice(0, 4)) ||
    date.getUTCMonth() + 1 !== Number(day.slice(5, 7)) ||
    date.getUTCDate() !== Number(day.slice(8, 10))
  ) {
    throw new InvalidManualAssetRecordError("记录日期无效");
  }
  return day;
}

export function manualAssetRecordChange(
  current: ManualAssetRecord | undefined, previous: unknown, input: ManualAssetRecordInput, currentDay: string,
): ManualAssetRecordInput | null {
  if (input.day > currentDay) throw new InvalidManualAssetRecordError("记录日期不能晚于今天");
  assertManualRecordCurrent(current, previous);
  if (current && current.currency === input.currency &&
      (input.note === undefined || input.note === (current.note ?? "")) &&
      decimalCompare(current.amount, input.amount) === 0) return null;
  return input;
}

export function parseManualAssetClass(
  value: unknown,
): ManualAssetClass | null {
  if (value === null || value === "") return null;
  if (
    value === "securities" ||
    value === "crypto" ||
    value === "cash" ||
    value === "other"
  ) {
    return value;
  }
  throw new InvalidManualAssetRecordError("手工资产类别无效");
}

export function manualAssetNote(value: unknown): { note?: string } {
  if (value === undefined) return {};
  if (typeof value !== "string" || value.trim().length > 1000) {
    throw new InvalidManualAssetRecordError("备注须为 1000 字以内的文本");
  }
  return { note: value.trim() };
}

export function parseManualAssetRecordInput(
  value: unknown,
): ManualAssetRecordInput {
  if (!isRecord(value)) {
    throw new InvalidManualAssetRecordError("手工资产记录格式无效");
  }
  return {
    day: parseManualAssetRecordDay(value.day),
    amount: parseManualAssetRecordAmount(value.amount),
    ...manualAssetNote(value.note),
    currency: normalizeCurrency(value.currency),
  };
}

export function parseCreateManualAssetSourceInput(
  value: unknown, today: string,
): CreateManualAssetSourceInput {
  if (!isRecord(value)) {
    throw new InvalidManualAssetRecordError("手工资产记录格式无效");
  }
  const manualAssetClass = parseManualAssetClass(value.manualAssetClass ?? null) ?? undefined;
  const enrollment = value.enrollment;
  if (enrollment !== undefined && !isSourceEnrollment(enrollment, today)) {
    throw new InvalidManualAssetRecordError("请核对收益账本与纳入日期，日期不能晚于今天");
  }
  return { label: normalizeLabel(value.label), manualAssetClass, enrollment };
}

export function defaultManualAssetRecordCurrency(
  records: readonly ManualAssetRecord[] | undefined,
): ManualAssetRecord["currency"] {
  if (!records?.length) return "CNY";
  const counts = new Map<ManualAssetRecord["currency"], number>();
  for (const { currency } of records) counts.set(currency, (counts.get(currency) ?? 0) + 1);
  let preferred = records[0];
  for (const record of records) {
    const difference = counts.get(record.currency)! - counts.get(preferred.currency)!;
    if (difference > 0 || (difference === 0 && record.day > preferred.day)) preferred = record;
  }
  return preferred.currency;
}
