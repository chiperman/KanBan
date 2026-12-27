import { decimalCompare, decimalMultiply } from "@/domain/decimal";
import type { ManualAssetRecord } from "@/domain/manual-asset-records";
import { AssetFinancialValue } from "./asset-financial-value";
import { formatAssetAmount } from "./asset-price-display";
import { VibeLink } from "./vibe/vibe-button";

// Only flag an isolated drop between two equal balances in the same currency.
export function balanceReview(records: ManualAssetRecord[]) {
  return records.find((row, i) => {
    const newer = records[i - 1], older = records[i + 1];
    return newer && older && newer.currency === row.currency && older.currency === row.currency &&
      decimalCompare(older.amount, newer.amount) === 0 && decimalCompare(older.amount, "0") > 0 &&
      decimalCompare(row.amount, "0") >= 0 && decimalCompare(decimalMultiply(row.amount, "10"), older.amount) < 0;
  });
}

export function BalanceReview({ record, name, link }: { record: ManualAssetRecord; name: string; link?: boolean }) {
  return <div className="balance-review">
    <span>{name} · {record.day} 余额 <AssetFinancialValue unit={record.currency}>{formatAssetAmount(record.amount)}</AssetFinancialValue> 低于前后两笔的 10%，请核对</span>
    {link && <VibeLink variant="text" href={"/assets?source=" + encodeURIComponent(record.sourceId)}>核对记录</VibeLink>}
  </div>;
}
