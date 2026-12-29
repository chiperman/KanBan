import { isCalendarDay, isIsoInstant } from "@/shared/guards";
import { decimalAdd, decimalCompare, decimalDivide, decimalToFixed } from "@/domain/decimal";
import { localSettlementDay, marketClose } from "@/domain/formal-settlement-schedule";

export type Evidence = {
  issued: string;
  digest: string;
  hkd: string;
  usdHkd: string;
  cash: string;
  marketValue: string;
  tradeDay?: string;
  settlementDays: string[];
  price?: { symbol: string; close: string; day: string };
};
export type MarketCloseResult = {
  day: string;
  session: "holiday" | "half" | "regular";
  evidence?: Evidence;
  gap?: "open" | "missing" | "unsupported" | "unverified" | "unavailable";
};

export function amount(value: unknown) {
  if (typeof value !== "string" || !/^-?\d{1,20}(\.\d{1,18})?$/.test(value)) throw new Error("结单金额无效");
  return value;
}

export function verifiedClose(row: MarketCloseResult, now: string) {
  const { day, session, evidence: proof } = row;
  if (!isCalendarDay(day) || !isIsoInstant(now) || !["regular", "half"].includes(session)) throw new Error("交易日无效");
  const at = marketClose(day, "US", { tradingDays: [day], halfTradingDays: session === "half" ? [day] : [] });
  if (at.getTime() > Date.parse(now)) throw new Error("尚未收盘");
  if (!proof) return null;
  if (!isCalendarDay(proof.issued) || proof.issued <= day || proof.issued > localSettlementDay(new Date(now), "Asia/Hong_Kong") ||
      !/^[a-f0-9]{64}$/.test(proof.digest) || (!proof.tradeDay && !proof.price) ||
      (proof.tradeDay !== undefined && proof.tradeDay !== day) ||
      (proof.price && (proof.price.day !== day || decimalCompare(amount(proof.price.close), "0") <= 0)) ||
      proof.settlementDays.some(d => !isCalendarDay(d) || d < day) ||
      decimalCompare(amount(proof.usdHkd), "0") <= 0 || decimalCompare(amount(proof.hkd), "0") < 0 ||
      decimalCompare(decimalAdd(amount(proof.cash), amount(proof.marketValue)), proof.hkd) !== 0)
    throw new Error("结单与交易日或账户总额不符");
  return { closeAt: at.toISOString(), USD: decimalToFixed(decimalDivide(proof.hkd, proof.usdHkd), 2), HKD: proof.hkd };
}
