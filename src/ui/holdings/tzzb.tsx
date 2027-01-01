import dynamic from "next/dynamic";
import type { useTzzbConnection } from "../tzzb-connection";
import type { ProfitColorScheme } from "../profit-color-scheme";
import { localScopeLabel } from "@/domain/current-portfolio";
import { share } from "./model";
import type { TzzbAccount, TzzbHolding } from "@/shared/tzzb-assets";
import { AssetFinancialValue } from "../asset-financial-value";
import { formatAssetQuantity, formatRecordedAmount } from "../asset-price-display";
import { formatShanghaiDateTime } from "../shanghai-date-time";
import { SourceSymbol } from "../source-symbol";
import { accountDetails, Details, holdingDetails, type snapshotContext, tzzbName } from "../tzzb-overview";
import { VibeButton } from "../vibe/vibe-button";
import { VibeIcon } from "../vibe/vibe-icon";

export type LocalAccount = { account: TzzbAccount; category: string; today: string; title: string; snapshot: ReturnType<typeof snapshotContext>; messages: string[] };
export type LocalPosition = {
  local: LocalAccount;
  holding?: TzzbHolding;
  key: string;
  value: string | null;
};

const StockDetail = dynamic(() => import("./tzzb-history"));

export function holdingId(row: TzzbHolding) {
  return JSON.stringify([row.code, row.currency]);
}

function LocalAmount({ value, visible, unit }: { value: string | null; visible: boolean; unit?: string }) {
  if (!visible) return <AssetFinancialValue>••••••</AssetFinancialValue>;
  if (value === null) return <>—</>;
  return <AssetFinancialValue unit={unit}>{formatRecordedAmount(value)}</AssetFinancialValue>;
}

export function emptyHoldings(account: TzzbAccount) {
  if (!account.balance) return "未读取到持仓";
  if (account.balance.partial) return "持仓待核对";
  return account.balance.holdings ? "暂无持仓" : "同花顺未提供持仓明细";
}

const logo = <SourceSymbol source={{ kind: "plugin:tzzb" }} />;

export function localPositions(row: LocalAccount, terms: string[], visible: boolean, currency: string): LocalPosition[] {
  const { account, title } = row;
  const label = [tzzbName, title, account.kind, row.category, "投资账本"].join(" ").toLowerCase();
  const remaining = terms.filter(word => !label.includes(word));
  const holdings = visible && account.balance?.holdings;
  if (!holdings || !holdings.length) return remaining.length ? [] : [{ local: row, key: account.key, value: null }];
  // 原币市值始终取自同花顺，不从数量和价格重算。
  return holdings.filter(h => remaining.every(word => [h.code, h.name].join(" ").toLowerCase().includes(word)))
    .map(h => ({ local: row, holding: h, key: account.key + holdingId(h), value: h.currency === currency ? h.value : null }));
}

export function LocalCard({ row, visible, visit }: { row: LocalAccount; visible: boolean; visit(): void }) {
  const { account: { balance, kind }, title, messages } = row;
  const count = balance?.holdings?.length;
  return <div className="tzzb-card">
    <VibeButton type="button" wrap onClick={visit}>
      <span className="slim-actions">{logo}<strong>{title}</strong><small>{row.category} · {kind}</small><VibeIcon name="arrow-right" /></span>
      <span><LocalAmount visible={visible} value={balance?.total ?? null} unit={balance?.currency ?? "币种未知"} /></span>
      <small>{visible && count != null && count + " 项持仓 · "}同花顺 · {localScopeLabel(row.account, row.today)}</small>
    </VibeButton>
    {visible && <Details title={title} messages={messages} />}
  </div>;
}

export function LocalRow({ row, visible, onVisit, total }: {
  row: LocalPosition; total: string | null; visible: boolean; onVisit(key: string, holding?: string): void;
}) {
  const { local: { account, title, messages }, holding } = row;
  const visit = () => onVisit(account.key, holding && holdingId(holding));
  const unit = holding?.currency ?? "币种未知";
  return <tr onClick={event => {
    if ((event.target as Element).closest("tr") === event.currentTarget && !(event.target as Element).closest("button")) visit();
  }}>
    <td><div className="slim-asset-name"><i />
      <VibeButton type="button" variant="text" size="compact" onClick={visit}>
        <strong>{holding?.code ?? title}</strong>
        <small>{holding ? holding.name : !visible ? "同花顺" : emptyHoldings(account)}</small>
      </VibeButton>
    </div></td>
    <td className="slim-sources"><span className="tzzb-assets__label">
      <VibeButton type="button" className="slim-source-name" size="compact" variant="text" onClick={() => onVisit(account.key)}>
        {logo}{title}
      </VibeButton>
      {visible && <Details title={title} messages={messages} />}
    </span></td>
    <td className="slim-quantity">{!visible ? "••••••" : holding?.quantity == null ? "—" : formatAssetQuantity(holding.quantity)}</td>
    <td>{!visible ? "••••••" : holding?.price == null ? <span title="未提供单价">—</span> :
      <AssetFinancialValue unit={unit}>{formatAssetQuantity(holding.price)}</AssetFinancialValue>}</td>
    <td><LocalAmount visible={visible} value={holding?.value ?? null} unit={unit} /></td>
    <td><small>{account.portfolio?.included ? visible && share(row.value, total)?.label || "—" : account.portfolio ? "未计入" : "待选择"}</small></td>
  </tr>;
}

export function LocalDetail({ row, selected, today, visible, onVisit, connection, scheme }: {
  connection: ReturnType<typeof useTzzbConnection>; scheme: ProfitColorScheme;
  row: LocalAccount; selected?: string; today: string; visible: boolean; onVisit(key: string, holding?: string): void;
}) {
  const { account, title, messages } = row;
  const data = account.balance;
  const holding = selected && visible ? data?.holdings?.find(h => holdingId(h) === selected) : undefined;
  if (selected && visible && !holding) return <p className="slim-empty">当前快照中没有这项持仓。</p>;
  if (!selected && visible && ["普通股票", "融资融券", "手工股票"].includes(account.kind)) {
    return <StockDetail row={row} scheme={scheme} connection={connection} onVisit={onVisit} />;
  }
  const name = holding ? [holding.code, holding.name].filter(Boolean).join(" ") : title;
  const unit = (holding ? holding.currency : data?.currency) ?? "币种未知";
  const date = holding ? holding.date : data?.date;
  const rows = data?.holdings;
  const showDates = rows?.some(h => h.date);
  const metrics = !visible ? [["账户总额", null]] : holding ? [
    ["持仓市值", holding.value], ["数量", holding.quantity], ["单价", holding.price],
  ] : [
    ["账户总额", data?.total], ["持仓市值", data?.market], ["可用资金", data?.available],
    ["现金余额", data?.cash], ["负债", data?.liability],
  ].filter(([label, value]) => label === "账户总额" || value != null);
  return <div className="slim-section slim-account">
    <div className="slim-row">
      <div className="slim-actions">
        <h1>{logo}{name}</h1>
        {visible && <Details title={name} messages={holding ? [...accountDetails(account, today, row.snapshot, false), ...holdingDetails(holding, today)] : messages} />}
        {holding && <VibeButton type="button" variant="text" onClick={() => onVisit(account.key)}>{title}<VibeIcon name="arrow-right" /></VibeButton>}
      </div>
    </div>
    <div className="holding-metrics account-metrics">
      {metrics.map(([label, value]) => <article key={label}><small>{label}</small>
        <div>{visible && value != null && (label === "数量" || label === "单价") ?
          <AssetFinancialValue unit={label === "数量" ? undefined : unit}>{formatAssetQuantity(value)}</AssetFinancialValue> :
          <LocalAmount visible={visible} value={value ?? null} unit={unit} />}</div>
      </article>)}
    </div>
    <div className="slim-actions">
      {visible && data && <>
        {date && <small>估值 {date}</small>}
        {data.uploaded && <small>同花顺同步 {data.uploaded}</small>}
        <small>KanBan 读取 {formatShanghaiDateTime(new Date(data.readAt))}</small>
        {(holding ? holding.defaulted : data.defaulted || rows?.some(h => h.defaulted)) && <small>看板默认人民币</small>}
      </>}
      <small>{localScopeLabel(account, today)}</small>
    </div>
    {!holding && visible && <section className="slim-section">
      <h2>账户持仓{rows && <small>{rows.length} 项</small>}</h2>
      {!rows?.length ? <p className="slim-empty">{emptyHoldings(account)}</p> :
        <div className="slim-table-wrap"><table className="slim-table">
          <thead><tr><th>资产</th><th>数量</th><th>单价</th><th>市值</th>{showDates && <th>估值日期</th>}</tr></thead>
          <tbody>{rows.map(h => <tr key={holdingId(h)} onClick={() => onVisit(account.key, holdingId(h))}>
            <td><div className="slim-asset-name"><i /><VibeButton type="button" variant="text" size="compact">
              <strong>{h.code}</strong><small>{h.name}</small></VibeButton></div></td>
            <td className="slim-quantity">{h.quantity === null ? "—" : formatAssetQuantity(h.quantity)}</td>
            <td>{h.price === null ? "—" : <AssetFinancialValue unit={h.currency ?? "币种未知"}>{formatAssetQuantity(h.price)}</AssetFinancialValue>}</td>
            <td><LocalAmount visible value={h.value} unit={h.currency ?? "币种未知"} /></td>
            {showDates && <td>{h.date ?? "—"}{h.date && h.date.slice(0, 10) < today && <small> · 已过期</small>}</td>}
          </tr>)}</tbody>
        </table></div>}
    </section>}
  </div>;
}
