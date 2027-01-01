import { Fragment, useState, type ReactNode } from "react";
import { decimalCompare, decimalDivide, decimalMultiply } from "@/domain/decimal";
import type { StockTrade, TzzbAccount, TzzbHolding } from "@/shared/tzzb-assets";
import { formatAssetQuantity, formatRecordedAmount } from "../asset-price-display";
import type { ProfitColorScheme } from "../profit-color-scheme";
import { VibeButton } from "../vibe/vibe-button";
import { VibeIcon } from "../vibe/vibe-icon";
import { useTablePagination, VibeTablePagination } from "../vibe/vibe-table-pagination";
import { share } from "./model";
import { PositionAmount } from "./table";
import { emptyHoldings, holdingId } from "./tzzb";

function quantity(value?: string | null) {
  return value == null ? "—" : formatAssetQuantity(value);
}
function price(value?: string | null) {
  return value == null ? "—" : formatRecordedAmount(value);
}

function Fields({ items, children }: { items: [string, ReactNode][]; children?: ReactNode }) {
  return <tr className="slim-child"><td colSpan={8}><div className="tzzb-fields">
    {items.map(([label, value]) => <div key={label}><small>{label}</small>{value}</div>)}
    {children}
  </div></td></tr>;
}

function Toggle({ label, open }: { label: string; open: boolean }) {
  return <td><VibeButton variant="text" size="compact" shape="square" aria-expanded={open}
    aria-label={(open ? "收起" : "展开") + label}><VibeIcon name="chevron" /></VibeButton></td>;
}

function profitRate(h: TzzbHolding) {
  if (!h.profit || !h.cost || !h.quantity || decimalCompare(h.cost, "0") <= 0 || decimalCompare(h.quantity, "0") <= 0) return null;
  return decimalMultiply(decimalDivide(h.profit, decimalMultiply(h.cost, h.quantity)), "100");
}

export function StockHoldings({ account, scheme, onVisit }: {
  account: TzzbAccount; scheme: ProfitColorScheme; onVisit(key: string, holding: string): void;
}) {
  const [expanded, setExpanded] = useState<string>();
  const data = account.balance;
  if (!data?.holdings?.length) return <p className="slim-empty">{emptyHoldings(account)}</p>;
  const pnl = (value?: string | null) => <PositionAmount visible value={value ?? null} scheme={scheme} />;
  return <div className="slim-table-wrap"><table className="slim-table">
    <thead><tr><th>资产</th><th className="tzzb-wide">数量</th><th className="tzzb-wide">成本价</th>
      <th className="tzzb-wide">现价</th><th>市值</th><th className="tzzb-wide">仓位</th><th>持仓盈亏</th><th /></tr></thead>
    <tbody>{data.holdings.map(h => {
      const id = holdingId(h);
      const open = id === expanded;
      const rate = profitRate(h);
      const part = h.currency && h.currency === data.currency ? share(h.value, data.total)?.label : null;
      return <Fragment key={id}>
        <tr onClick={() => setExpanded(open ? undefined : id)} data-selected={open || undefined}>
          <td><strong>{h.name || h.code}</strong><small>{h.name && h.code} {h.currency !== data.currency && (h.currency ?? "币种未知")}</small></td>
          <td className="tzzb-wide">{quantity(h.quantity)}</td><td className="tzzb-wide">{price(h.cost)}</td>
          <td className="tzzb-wide">{price(h.price)}</td>
          <td><PositionAmount visible value={h.value} /><small className="tzzb-narrow">{quantity(h.quantity)}</small></td>
          <td className="tzzb-wide">{part || "—"}</td>
          <td>{pnl(h.profit)}{rate !== null && <small>{pnl(rate)}%</small>}</td>
          <Toggle label={h.code + " 持仓明细"} open={open} />
        </tr>
        {open && <Fields items={[
          ["持有天数", quantity(h.days)], ["数量", quantity(h.quantity)], ["成本价 / 现价", price(h.cost) + " / " + price(h.price)],
          ["仓位", part || "—"], ["本周盈亏", pnl(h.weekProfit)], ["本月盈亏", pnl(h.monthProfit)],
          ["本年盈亏", pnl(h.yearProfit)], ["估值日期", h.date ?? "未提供"],
        ]}>
          <VibeButton variant="text" size="compact" onClick={() => onVisit(account.key, id)}>持仓详情<VibeIcon name="arrow-right" /></VibeButton>
        </Fields>}
      </Fragment>;
    })}</tbody>
  </table></div>;
}

export function Trades({ trades }: { trades: StockTrade[] }) {
  const [operation, setOperation] = useState("");
  const [expanded, setExpanded] = useState<StockTrade>();
  const filtered = operation ? trades.filter(t => t.operation === operation) : trades;
  const page = useTablePagination(filtered, operation);
  return <div {...page.listProps}>
    <div className="slim-row tzzb-filters">
      <div className="slim-actions">
        {["", ...new Set(trades.map(t => t.operation))].map(name => <VibeButton variant="text" size="compact" key={name}
          aria-pressed={operation === name} onClick={() => { setOperation(name); setExpanded(undefined); }}>{name || "全部"}</VibeButton>)}
      </div>
      <small>{filtered.at(-1)?.day} 至 {filtered[0]?.day} · {filtered.length} 笔</small>
    </div>
    <div className="slim-table-wrap"><table className="slim-table tzzb-trades">
      <thead><tr><th>日期</th><th>证券</th><th>操作</th><th className="tzzb-wide">成交价</th>
        <th className="tzzb-wide">数量</th><th className="tzzb-wide">费用</th><th>发生金额</th><th /></tr></thead>
      <tbody>{page.visibleItems.map((t, i) => {
        const open = t === expanded;
        return <Fragment key={i}>
          <tr data-selected={open || undefined} onClick={() => setExpanded(open ? undefined : t)}>
            <td><span className="tzzb-wide">{t.day.slice(0, 5)}</span>{t.day.slice(5)}</td>
            <td>{t.name || t.code || "—"}{t.name && <small>{t.code}</small>}</td><td>{t.operation}</td>
            <td className="tzzb-wide">{price(t.price)}</td><td className="tzzb-wide">{quantity(t.quantity)}</td>
            <td className="tzzb-wide">{price(t.fee)}</td><td>{price(t.amount)}</td>
            <Toggle label={t.day + " " + t.operation + "明细"} open={open} />
          </tr>
          {open && <Fields items={[
            ["日期", t.day], ["成交价", price(t.price)], ["数量", quantity(t.quantity)],
            ["费用合计", price(t.fee)], ["佣金", price(t.commission)], ["过户费", price(t.transferFee)],
          ]} />}
        </Fragment>;
      })}</tbody>
    </table></div>
    {page.controls.pageCount > 1 && <div className="slim-pages"><VibeTablePagination pagination={page.controls} label="流水分页" /></div>}
  </div>;
}
