import { isCalendarDay, isRecord } from "@/shared/guards";
import type { ManualAssetClass } from "@/domain/assets";

export type InvestmentBookId = "us-stocks" | "a-shares" | "crypto";

export type SourceEnrollment = { bookId: InvestmentBookId; fromDay: string };

export function isSourceEnrollment(value: unknown, today: string): value is SourceEnrollment {
  return isRecord(value) && isInvestmentBookId(value.bookId) &&
    isCalendarDay(value.fromDay) && value.fromDay <= today;
}

export type BookMember = {
  sourceId: string;
  bookId: InvestmentBookId;
  fromDay: string | null;
  toDay: string | null;
  confirmed: boolean;
};

export function isBookMemberOnDay(member: BookMember, day: string): boolean {
  return (member.fromDay === null || member.fromDay <= day) &&
    (member.toDay === null || day < member.toDay);
}

export function bookScopeChangeDays(members: readonly BookMember[]) {
  return members.filter(member => member.confirmed && member.fromDay !== member.toDay)
    .flatMap(member => [member.fromDay, member.toDay]).filter(day => day !== null).sort();
}

/** 整账金额只能沿用到首次范围变化之前。即使成员后来退出，也不恢复之前的整账金额。 */
export function createBookCarryLimit(members: readonly BookMember[], adjustments: readonly { day: string }[] = []) {
  if (members.some(member => !member.confirmed)) return (day: string) => day;
  const changes = [...bookScopeChangeDays(members), ...adjustments.map(row => row.day)].sort();
  return (day: string) => changes.find(change => change > day);
}

export interface SourceBookIdentity {
  kind: string;
  manualAssetClass?: ManualAssetClass;
  investmentBookId?: InvestmentBookId | null;
}

export function isInvestmentBookId(value: unknown): value is InvestmentBookId {
  return value === "us-stocks" || value === "a-shares" || value === "crypto";
}

/** 仅兼容旧来源；未知插件绝不默认归入虚拟货币账本。 */
export function sourceInvestmentBookId(source: SourceBookIdentity): InvestmentBookId | null {
  if (source.kind === "manual") {
    return source.manualAssetClass === "securities" ? "a-shares" :
      source.manualAssetClass === "crypto" ? "crypto" : null;
  }
  if (source.investmentBookId !== undefined) return source.investmentBookId;
  if (source.kind === "longbridge") return "us-stocks";
  return ["binance", "okx", "bitget", "bit", "evm-watch-ethereum", "evm-watch-bsc"].includes(source.kind)
    ? "crypto" : null;
}

export function previewBookId(provider: string, declared?: InvestmentBookId | null) {
  const kind = provider === "ethereum" || provider === "bsc" ? "evm-watch-" + provider : provider;
  return sourceInvestmentBookId({ kind, investmentBookId: declared });
}

export function normalizedSourceBookId(source: SourceBookIdentity): InvestmentBookId | null {
  if (source.investmentBookId !== undefined && source.investmentBookId !== null &&
      !isInvestmentBookId(source.investmentBookId)) throw new Error("账户的账本归属无效");
  const bookId = sourceInvestmentBookId(source);
  if (source.kind === "manual" && source.investmentBookId !== undefined &&
      source.investmentBookId !== bookId) throw new Error("手工账户账本与资产类别不一致");
  return bookId;
}
