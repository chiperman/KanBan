import { useBookReporting } from "./investment-books/reporting";
import type { BookRecord } from "@/domain/investment-books";
import { decimalCompare } from "@/domain/decimal";
import { formatAssetAmount, formatRecordedAmount } from "@/ui/asset-price-display";
import { AssetFinancialValue } from "@/ui/asset-financial-value";

/** 读取已存结单的原币备注，仅用于展示，账本金额仍是原有 USD 本金。 */
export function longbridgeOriginalFundingAmount(record: BookRecord) {
  if (record.origin !== "statement" || record.bookId !== "us-stocks" || record.currency !== "USD" ||
      (record.kind !== "deposit" && record.kind !== "withdrawal")) return null;
  const match = /^(?:长桥原币|长桥结单；原币) HKD (-?\d+(?:\.\d+)?)；/.exec(record.note);
  if (!match || decimalCompare(match[1], "0") !== (record.kind === "deposit" ? 1 : -1)) return null;
  return { amount: match[1].replace(/^-/, ""), currency: "HKD" as const };
}

export function InvestmentBookRecordAmount({ day, amount, currency, record, masked = false, checking = false }: {
  day: string;
  amount: string | null;
  currency: string;
  record?: BookRecord;
  masked?: boolean;
  checking?: boolean;
}) {
  const reporting = useBookReporting();
  if (amount === null) return <>数据不足</>;
  const original = record ? longbridgeOriginalFundingAmount(record) : null;
  const shown = reporting.money(amount, currency, day);
  const converted = shown.currency !== currency && shown.currency !== original?.currency;
  const saved = checking && !masked && record?.origin === "manual" ? record : undefined;
  const format = saved ? formatRecordedAmount : formatAssetAmount;
  return <>
    <AssetFinancialValue unit={original?.currency ?? currency}>{masked ? "••••••" : format(original?.amount ?? amount)}</AssetFinancialValue>
    {converted && <small className="investment-books__basis">折合 <AssetFinancialValue unit={shown.currency}>{masked ? "••••••" : formatAssetAmount(shown.amount)}</AssetFinancialValue></small>}
    {saved?.valuationSource === "automatic" && decimalCompare(saved.amount, amount) !== 0 ? (
      <small className="investment-books__basis investment-books__record-total">
        <span>已存金额</span>
        <span><AssetFinancialValue unit={saved.currency}>{formatRecordedAmount(saved.amount)}</AssetFinancialValue></span>
      </small>
    ) : null}
    {original ? <small className="investment-books__basis">折合 <AssetFinancialValue unit={currency}>{masked ? "••••••" : formatAssetAmount(amount)}</AssetFinancialValue></small> : null}
  </>;
}
