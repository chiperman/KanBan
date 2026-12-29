import type { ManualAssetRecord } from "@/domain/manual-asset-records";
import { AssetFinancialValue } from "./asset-financial-value";
import { formatAssetAmount } from "./asset-price-display";
import { VibeLink } from "./vibe/vibe-button";

export function BalanceReview({ record, name, link }: { record: ManualAssetRecord; name: string; link?: boolean }) {
  return <div className="balance-review">
    <span>{name} · {record.day} 余额 <AssetFinancialValue unit={record.currency}>{formatAssetAmount(record.amount)}</AssetFinancialValue> 低于前后两笔的 10%，请核对</span>
    {link && <VibeLink variant="text" href={"/assets?source=" + encodeURIComponent(record.sourceId)}>核对记录</VibeLink>}
  </div>;
}
