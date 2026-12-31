import { longbridgeQuoteTime } from "@/domain/longbridge-realtime";
import { QuoteTime } from "../longbridge-realtime-notice";
import { usePausedQuotes } from "../use-longbridge-realtime";
import { LocalRow, type LocalPosition } from "./tzzb";
import { Fragment, useId, useState } from "react";
import { assetSourceDisplayName } from "@/domain/asset-source-display-name";
import type { ReportingCurrency } from "@/domain/valuation";
import { AssetFinancialValue } from "../asset-financial-value";
import { assetHoldingDisplayName } from "../asset-holding-display";
import { formatAssetAmount, formatAssetQuantity, formatAssetUnitPrice } from "../asset-price-display";
import { profitDirection, type ProfitColorScheme } from "../profit-color-scheme";
import { signedAmount } from "../signed-amount";
import { SourceSymbol } from "../source-symbol";
import { VibeButton } from "../vibe/vibe-button";
import { VibeSelect } from "../vibe/vibe-field";
import { VibeIcon } from "../vibe/vibe-icon";
import { useTablePagination, VibeTablePagination } from "../vibe/vibe-table-pagination";
import { holdingAccounts, share, type HoldingGroup, type Position } from "./model";
import type { TableBookmark } from "./navigation";

export function PositionAmount({ value, visible, scheme, unit }: {
  value: string | null;
  visible: boolean;
  scheme?: ProfitColorScheme;
  unit?: string;
}) {
  if (!visible) return <AssetFinancialValue>••••••</AssetFinancialValue>;
  if (value == null) return <>—</>;
  return <span className="profit-color-value" data-profit-color-scheme={scheme}
    data-profit-direction={scheme && profitDirection(value)}>
    <AssetFinancialValue unit={unit}>{scheme ? signedAmount(value, formatAssetAmount) : formatAssetAmount(value)}</AssetFinancialValue>
  </span>;
}

type TableContext = {
  currency: ReportingCurrency;
  visible: boolean;
  scheme: ProfitColorScheme;
  onSource(id: string): void;
};

function SourceCell({ row, onSource }: Pick<TableContext,"onSource"> & {row: Position}) {
  return <VibeButton type="button" className="slim-source-name" size="compact" variant="text"
    onClick={() => onSource(row.source.id)}>
    <SourceSymbol source={row.source} />{assetSourceDisplayName(row.source)}
  </VibeButton>;
}

function PositionCells({ row, visible, scheme }: { row: Position | HoldingGroup } & Pick<TableContext,"visible" | "scheme">) {
  const quantity = "quantity" in row ? row.quantity : row.holding?.quantity;
  return <>
    <td className="slim-quantity">{!visible ? "••••••" : quantity == null ? "—" : formatAssetQuantity(quantity)}</td>
    <td><PositionAmount value={row.cost} visible={visible} /></td>
    <td><PositionAmount value={row.profit} scheme={scheme} visible={visible} /></td>
    <td><PositionAmount value={row.value} visible={visible} />{visible && <PausedPrice row={row} />}</td>
  </>;
}

export function useHoldingsTable(groups: (HoldingGroup | LocalPosition)[] | null, scope: string, saved?: TableBookmark) {
  const [expanded, setExpanded] = useState<string | null>(saved?.expanded ?? null);
  const [size, setSize] = useState(saved?.size ?? "25");
  const [initial] = useState(saved);
  const index = initial?.scope === scope && initial.size === size ? (initial.page - 1) * Number(size) : -1;
  const page = useTablePagination(groups, scope + "/" + size, index, Number(size));
  const bookmark: TableBookmark = { expanded, size, scope, page: page.controls.currentPage };
  return { expanded, setExpanded, size, setSize, page, bookmark };
}

export function HoldingsTable({ groups, total, account, table, ascending, onSort, onPosition, onLocal, ...context }: TableContext & {
  groups: (HoldingGroup | LocalPosition)[];
  onLocal(key: string, holding?: string): void;
  total: string | null;
  account?: boolean;
  table: ReturnType<typeof useHoldingsTable>;
  ascending: boolean;
  onSort(): void;
  onPosition(key: string, sourceId?: string): void;
}) {
  const { currency, visible, onSource } = context;
  const { expanded, setExpanded, size, setSize, page } = table;
  const id = useId();
  const seen = new Set<string>();
  const valueSort = <th aria-sort={visible ? ascending ? "ascending" : "descending" : undefined}>
    <VibeButton type="button" variant="text" size="compact" onClick={onSort} disabled={!visible}>
      市值 · {currency}{visible && (ascending ? " ↑" : " ↓")}
    </VibeButton></th>;
  return <section aria-label="持仓列表" {...page.listProps}>
    <div className="slim-table-wrap">
      <table className="slim-table" data-testid="asset-positions"><thead>
        <tr><th>资产</th>{account ? <><th>数量</th><th>成本价</th><th>浮盈亏</th>{valueSort}</> :
          <><th className="slim-sources">持有账户</th><th>数量</th><th>单价</th>{valueSort}<th>范围占比</th></>}</tr>
      </thead><tbody>
        {page.visibleItems.map(group => {
          if ("local" in group) {
            const id = group.local.account.key;
            const first = !seen.has(id);
            seen.add(id);
            return <LocalRow key={group.key} row={group} visible={visible} currency={currency} first={first} onVisit={onLocal} />;
          }
          const { key, label, holding, parts, sources } = group;
          const children = sources.length > 1 ? holdingAccounts(group) : parts;
          const many = children.length > 1;
          const open = key === expanded && many;
          const name = holding?.name && holding.name !== label ? holding.name : "";
          function visit() { if (holding) onPosition(key); else onSource(sources[0].id); }
          return <Fragment key={key}>
            <tr data-selected={open || undefined} onClick={event => {
              if (!(event.target as Element).closest("button")) visit();
            }}>
              <td><div className="slim-asset-name">
                {many ? <VibeButton type="button" variant="text" size="compact" shape="square"
                  aria-label={`${open ? "收起" : "展开"} ${label} 明细`} aria-expanded={open}
                  onClick={() => setExpanded(open ? null : key)}><VibeIcon name="chevron" still /></VibeButton> : <i />}
                <VibeButton type="button" variant="text" size="compact" onClick={visit}>
                  <strong>{label}</strong>{name && <small>{name}</small>}
                </VibeButton>
              </div></td>
              {account ? <PositionCells row={group} {...context} /> : <>
                <td className="slim-sources">{!holding ? "手工余额" : !many ?
                  <SourceCell row={parts[0]} onSource={onSource} /> :
                  <VibeButton type="button" size="compact" variant="text" className="slim-stack"
                    aria-expanded={open} onClick={() => setExpanded(open ? null : key)}>
                    {sources.slice(0,3).map(source => <SourceSymbol key={source.id} source={source} />)}
                    <small>{sources.length > 1 ? `${sources.length} 个账户` : `${parts.length} 项持仓`}</small>
                  </VibeButton>}</td>
                <MarketCells row={group} total={total} visible={visible} />
              </>}
            </tr>
            {open && children.map(row => {
              const part = "parts" in row ? row.parts[0] : row;
              const visitPart = () => onPosition(key, part.source.id);
              return <tr className="slim-child" key={part.key} onClick={event => {
                if (!(event.target as Element).closest("button")) visitPart();
              }}>
                <td><VibeButton type="button" variant="text" size="compact" onClick={visitPart}>
                  {sources.length > 1 ? label : part.holding && assetHoldingDisplayName(part.holding)}
                </VibeButton></td>
                {account ? <PositionCells row={row} {...context} /> : <>
                  <td className="slim-sources"><SourceCell row={part} onSource={onSource} /></td>
                  <MarketCells row={row} total={total} visible={visible} />
                </>}
              </tr>;
            })}
          </Fragment>;
        })}
      </tbody></table>
      {!groups.length && <p className="slim-empty" role="status">没有符合条件的持仓</p>}
    </div>
    {groups.length > 25 && <div className="slim-pages">
      <VibeSelect fieldId={id} variant="compact" label="每页条数" hideLabel value={size} onValueChange={setSize}
        options={["25","50","100"].map(value => ({ value, label: value + " 条 / 页" }))} />
      <VibeTablePagination label="持仓分页" pagination={page.controls} />
    </div>}
  </section>;
}

function PausedPrice({ row }: { row: Position | HoldingGroup }) {
  const paused = usePausedQuotes();
  const stopped = ("parts" in row ? row.parts : [row]).filter(part =>
    part.holding && paused.get(part.source.id)?.has(part.holding.symbol));
  const timestamp = stopped.length === 1 ? longbridgeQuoteTime(stopped[0].holding?.quoteEvidence?.quotedAt) : null;
  if (!stopped.length) return null;
  return <small className="quote-paused">
    {"parts" in row && stopped.length < row.parts.length ? "部分停更" : "停更"} {timestamp && <QuoteTime time={timestamp} />}
  </small>;
}

function MarketCells({ row, total, visible }: { row: Position | HoldingGroup; total: string | null; visible: boolean }) {
  const { holding, price, value } = row;
  const quantity = "quantity" in row ? row.quantity : holding?.quantity;
  const ratio = visible && share(value, total);
  return <>
    <td className="slim-quantity">{!visible ? "••••••" : quantity == null ? "—" : formatAssetQuantity(quantity)}</td>
    <td>{!visible ? "••••••" : price != null && holding ?
      <AssetFinancialValue>{formatAssetUnitPrice(price, holding.assetClass)}</AssetFinancialValue> : "—"}
      {visible && <PausedPrice row={row} />}</td>
    <td>{visible && value == null ? holding?.valuation.status === "quote-unavailable" ? "暂无报价" : holding?.valuation.status === "unvalued" ? "未估值" : "无法折算" :
      <PositionAmount value={value} visible={visible} />}</td>
    <td>{ratio ? <div className="slim-share"><i><span style={{ width: ratio.width + "%" }} /></i>{ratio.label}</div> : "—"}</td>
  </>;
}
