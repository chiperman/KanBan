import { isCalendarDay, isIsoInstant } from "@/shared/guards";
import { shanghaiDay } from "@/domain/daily-asset-snapshots";

export type SourceInvestmentRecordKind = "opening" | "deposit" | "withdrawal" | "valuation";
export type SourceInvestmentCurrency = "USD" | "CNY" | "HKD";
export interface SourceInvestmentRecord {
  id: string;
  sourceId: string;
  day: string;
  kind: SourceInvestmentRecordKind;
  amount: string;
  currency: SourceInvestmentCurrency;
  recordedAt: string;
}
export type SourceInvestmentRecordInput = Pick<SourceInvestmentRecord, "id" | "day" | "kind" | "amount" | "currency">;
export class InvalidSourceInvestmentRecordError extends Error {}

export function isFundingBeforeOpening(row: Pick<SourceInvestmentRecord, "day" | "kind">, openingDay: string) {
  return row.kind !== "valuation" && row.day < openingDay;
}

export function isSourceInvestmentRecordAmount(value: unknown, kind: SourceInvestmentRecordKind): value is string {
  return typeof value === "string" && /^(?:0|[1-9]\d{0,17})(?:\.\d{1,8})?$/.test(value) &&
    ((kind !== "deposit" && kind !== "withdrawal") || /[1-9]/.test(value));
}

export function parseSourceInvestmentRecordAmount(value: unknown, kind: SourceInvestmentRecordKind): string {
  if (!isSourceInvestmentRecordAmount(value, kind)) throw new InvalidSourceInvestmentRecordError("来源投资记录金额无效");
  return value;
}

export function parseSourceInvestmentRecordInput(value: unknown, capturedAt: string): SourceInvestmentRecordInput {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new InvalidSourceInvestmentRecordError("来源投资记录格式无效");
  const raw = value as Record<string, unknown>;
  if (typeof raw.id !== "string" || !raw.id.trim() || raw.id.length > 500) throw new InvalidSourceInvestmentRecordError("来源投资记录 ID 无效");
  if (!isIsoInstant(capturedAt)) throw new InvalidSourceInvestmentRecordError("记账时间无效");
  if (!isCalendarDay(raw.day) || raw.day > shanghaiDay(capturedAt)) throw new InvalidSourceInvestmentRecordError("来源投资记录日期无效或晚于今天");
  if (raw.kind !== "opening" && raw.kind !== "deposit" && raw.kind !== "withdrawal" && raw.kind !== "valuation") throw new InvalidSourceInvestmentRecordError("来源投资记录类型无效");
  const amount = parseSourceInvestmentRecordAmount(raw.amount, raw.kind);
  if (raw.currency !== "USD" && raw.currency !== "CNY" && raw.currency !== "HKD") throw new InvalidSourceInvestmentRecordError("来源投资记录币种无效");
  return { id: raw.id, day: raw.day, kind: raw.kind, amount, currency: raw.currency };
}
