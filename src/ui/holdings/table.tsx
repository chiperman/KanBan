import { Fragment, useId, useState } from "react";
import { assetSourceDisplayName } from "@/domain/asset-source-display-name";
import type { WorkbenchSource } from "@/domain/asset-sources";
import type { ReportingCurrency } from "@/domain/valuation";
import { AssetFinancialValue } from "../asset-financial-value";
import { assetHoldingDisplayName } from "../asset-holding-display";
import { formatAssetAmount, formatAssetQuantity, formatAssetUnitPrice } from "../asset-price-display";
import { profitDirection, type ProfitColorScheme } from "../profit-color-scheme";
import { signedAmount } from "../signed-amount";
import { SourceSymbol } from "../source-symbol";
import { isLocalTzzbSource } from "../tzzb-sources";
import { VibeButton } from "../vibe/vibe-button";
import { VibeSelect } from "../vibe/vibe-field";
import { VibeIcon } from "../vibe/vibe-icon";
import { useTablePagination, VibeTablePagination } from "../vibe/vibe-table-pagination";
import { share, type HoldingGroup, type Position } from "./model";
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

export function PositionPrice({ row, visible, unit, cost = false }: {
  row: Position | HoldingGroup; visible: boolean; unit?: string; cost?: boolean;
}) {
  const source = "parts" in row ? row.parts[0].source : row.source;
  const value = cost ? row.cost : row.price;
  const local = isLocalTzzbSource(source);
  if (cost && !local) return <PositionAmount value={value} visible={visible} />;
  return <AssetFinancialValue unit={unit}>{!visible ? "••••••" : value == null || !row.holding ? "—"
    : formatAssetUnitPrice(value, row.holding.assetClass, local ? 4 : 2)}</AssetFinancialValue>;
}

function PositionCells({ row, visible, scheme, showPrice }: {
  row: Position | HoldingGroup; showPrice?: boolean;
} & Pick<TableContext,"visible" | "scheme">) {
  const quantity = "quantity" in row ? row.quantity : row.holding?.quantity;
  return <>
    <td className="slim-quantity">{!visible ? "••••••" : quantity == null ? "—" : formatAssetQuantity(quantity)}</td>
    {showPrice && <td><PositionPrice row={row} visible={visible} /></td>}
    <td><PositionPrice row={row} visible={visible} cost /></td>
    <td><PositionAmount value={row.profit} scheme={scheme} visible={visible} /></td>
    <td><PositionAmount value={row.value} visible={visible} /></td>
  </>;
}

export function PositionSources({ rows, ...context }: TableContext & { rows: Position[] }) {
  return <section className="slim-section">
    <h2>持仓来源</h2>
    <div className="slim-table-wrap"><table className="slim-table"><thead>
      <tr><th>来源</th><th>数量</th><th>成本价</th><th>浮盈亏</th><th>市值 · {context.currency}</th></tr>
    </thead>
    <tbody>{rows.map(row => <tr key={row.key} onClick={event => {
      if (!(event.target as Element).closest("button")) context.onSource(row.source.id);
    }}>
      <td><SourceCell row={row} onSource={context.onSource} /></td>
      <PositionCells row={row} {...context} />
    </tr>)}</tbody></table></div>
  </section>;
}

export function useHoldingsTable(groups: HoldingGroup[] | null, scope: string, saved?: TableBookmark) {
  const [expanded, setExpanded] = useState<string | null>(saved?.expanded ?? null);
  const [size, setSize] = useState(saved?.size ?? "25");
  const [initial] = useState(saved);
  const index = initial?.scope === scope && initial.size === size ? (initial.page - 1) * Number(size) : -1;
  const page = useTablePagination(groups, scope + "/" + size, index, Number(size));
  const bookmark: TableBookmark = { expanded, size, scope, page: page.controls.currentPage };
  return { expanded, setExpanded, size, setSize, page, bookmark };
}

export function HoldingsTable({ groups, total, account, table, ascending, onSort, onPosition, ...context }: TableContext & {
  groups: HoldingGroup[];
  total: string | null;
  account?: WorkbenchSource;
  table: ReturnType<typeof useHoldingsTable>;
  ascending: boolean;
  onSort(): void;
  onPosition(key: string): void;
}) {
  const { currency, visible, onSource } = context;
  const showPrice = account && isLocalTzzbSource(account);
  const { expanded, setExpanded, size, setSize, page } = table;
  const id = useId();
  const valueSort = <th aria-sort={visible ? ascending ? "ascending" : "descending" : undefined}>
    <VibeButton type="button" variant="text" size="compact" onClick={onSort} disabled={!visible}>
      市值 · {currency}{visible && (ascending ? " ↑" : " ↓")}
    </VibeButton></th>;
  return <section aria-label="持仓列表" {...page.listProps}>
    <div className="slim-table-wrap">
      <table className="slim-table" data-testid="asset-positions"><thead>
        <tr><th>资产</th>{account ? <><th>数量</th>{showPrice && <th>现价 · {currency}</th>}<th>成本价</th><th>浮盈亏</th>{valueSort}</> :
          <><th className="slim-sources">分布来源</th><th>数量</th><th>单价</th>{valueSort}<th>占比</th></>}</tr>
      </thead><tbody>
        {page.visibleItems.map(group => {
          const { key, label, holding, parts, sources } = group;
          const many = parts.length > 1;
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
              {account ? <PositionCells row={group} showPrice={showPrice} {...context} /> : <>
                <td className="slim-sources">{!holding ? "手工余额" : !many ?
                  <SourceCell row={parts[0]} onSource={onSource} /> :
                  <VibeButton type="button" size="compact" variant="text" className="slim-stack"
                    aria-expanded={open} onClick={() => setExpanded(open ? null : key)}>
                    {sources.slice(0,3).map(source => <SourceSymbol key={source.id} source={source} />)}
                    <small>{sources.length > 1 ? `${sources.length} 个来源` : `${parts.length} 项持仓`}</small>
                  </VibeButton>}</td>
                <MarketCells row={group} total={total} visible={visible} />
              </>}
            </tr>
            {open && parts.map(row => <tr className="slim-child" key={row.key} onClick={event => {
              if (!(event.target as Element).closest("button")) onSource(row.source.id);
            }}>
              <td>{row.holding && assetHoldingDisplayName(row.holding)}</td>
              {account ? <PositionCells row={row} showPrice={showPrice} {...context} /> : <>
                <td className="slim-sources"><SourceCell row={row} onSource={onSource} /></td>
                <MarketCells row={row} total={total} visible={visible} />
              </>}
            </tr>)}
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

function MarketCells({ row, total, visible }: { row: Position | HoldingGroup; total: string | null; visible: boolean }) {
  const { holding, value } = row;
  const quantity = "quantity" in row ? row.quantity : holding?.quantity;
  const ratio = visible && share(value, total);
  return <>
    <td className="slim-quantity">{!visible ? "••••••" : quantity == null ? "—" : formatAssetQuantity(quantity)}</td>
    <td><PositionPrice row={row} visible={visible} /></td>
    <td>{visible && value == null ? holding?.valuation.status === "unvalued" ? "未估值" : "无法折算" :
      <PositionAmount value={value} visible={visible} />}</td>
    <td>{ratio ? <div className="slim-share"><i><span style={{ width: ratio.width + "%" }} /></i>{ratio.label}</div> : "—"}</td>
  </>;
}
