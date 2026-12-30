import { memo, use } from "react";
import { decimalCompare } from "@/domain/decimal";
import type { InvestmentIndex } from "@/domain/investment-periods";
import { PortfolioDetails } from "../portfolio-details";
import { VibeButton } from "../vibe/vibe-button";
import { bookMoney } from "./shared";

export const ReturnBalances = memo(function ReturnBalances({ index, day, visible, onFunds }: {
  onFunds?: () => void;
  index: InvestmentIndex;
  day: string;
  visible: boolean;
}) {
  const { balances, balanceStatus } = use(PortfolioDetails);
  const { currency } = index.ledger.book;
  const total = index.points.get(day)?.total ?? null;
  const details = balances?.(index, day, visible);
  const rows = details?.rows ?? [];
  if (visible) rows.sort((a, b) => a.amount === null ? Number(b.amount !== null)
    : b.amount === null ? -1 : decimalCompare(b.amount, a.amount));
  const money = (amount: string) => visible ? bookMoney(amount) : "••••••";

  return <div className="return-balances">
    <strong><span>当日资产</span><span>{total === null ? "暂无估值" : money(total) + " " + currency}</span></strong>
    {balanceStatus}
    {details?.notice && <small>{details.notice}</small>}
    {rows.map(row => <div className="return-balance" key={row.id}>
      <span>{row.label}{row.carried && <> <time dateTime={row.carried}>
        沿用 {row.carried.slice(0, 4) === day.slice(0, 4) ? row.carried.slice(5) : row.carried}
      </time></>}</span>
      <span>{row.amount !== null ? money(row.amount) : row.incomplete ? "数据不完整" : "暂无记录"}</span>
    </div>)}
    {onFunds && <VibeButton type="button" variant="text" size="compact" onClick={onFunds}>查看当日流水</VibeButton>}
  </div>;
});
