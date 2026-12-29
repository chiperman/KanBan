import { useId, useState } from "react";
import { assetSourceDisplayName } from "@/domain/asset-source-display-name";
import type { ReportingCurrency } from "@/domain/valuation";
import { AssetFinancialValue } from "../asset-financial-value";
import { formatAssetAmount, formatAssetQuantity, formatAssetUnitPrice } from "../asset-price-display";
import { profitDirection, type ProfitColorScheme } from "../profit-color-scheme";
import { signedAmount } from "../signed-amount";
import { SourceSymbol } from "../source-symbol";
import { VibeButton } from "../vibe/vibe-button";
import { VibeSelect } from "../vibe/vibe-field";
import { VibeIcon } from "../vibe/vibe-icon";
import { useTablePagination, VibeTablePagination } from "../vibe/vibe-table-pagination";
import { accountAllocations, share, type HoldingGroup, type Position } from "./model";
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

function PositionCells({ row, visible, scheme }: { row: Position | HoldingGroup } & Pick<TableContext,"visible" | "scheme">) {
  const quantity = "quantity" in row ? row.quantity : row.holding?.quantity;
  return <>
    <td className="slim-quantity">{!visible ? "••••••" : quantity == null ? "—" : formatAssetQuantity(quantity)}</td>
    <td><PositionAmount value={row.cost} visible={visible} /></td>
    <td><PositionAmount value={row.profit} scheme={scheme} visible={visible} /></td>
    <td><PositionAmount value={row.value} visible={visible} /></td>
  </>;
}

export function PositionSources({ rows, total, visible, currency, onSource }: TableContext & {
  rows: Position[];
  total: string | null;
}) {
  const allocations = accountAllocations(rows, total);
  return <section className="slim-section">
    <header className="slim-row">
      <h2>持有账户</h2>
      <small>{allocations.length} 个账户</small>
    </header>
    <div className="slim-account-list">
      {allocations.map(allocation => {
        const quantity = visible ? allocation.quantity : null;
        return <VibeButton key={allocation.key} type="button" variant="text"
          className="vibe-button--row slim-holding-account" onClick={() => onSource(allocation.source.id)}>
          <span className="slim-holding-account__identity">
            <span><SourceSymbol source={allocation.source} />{assetSourceDisplayName(allocation.source)}</span>
            <small>{!visible ? "••••••" : quantity == null ? "—" : formatAssetQuantity(quantity)}
              {visible && allocation.ratio && <> · {allocation.ratio.label}</>}</small>
          </span>
          <span className="slim-holding-account__value">
            <PositionAmount value={allocation.value} visible={visible} />
            <small>{currency}<VibeIcon name="chevron" still /></small>
          </span>
        </VibeButton>;
      })}
    </div>
  </section>;
}

export function useHoldingsTable(groups: HoldingGroup[] | null, scope: string, saved?: TableBookmark) {
  const [size, setSize] = useState(saved?.size ?? "25");
  const [initial] = useState(saved);
  const index = initial?.scope === scope && initial.size === size ? (initial.page - 1) * Number(size) : -1;
  const page = useTablePagination(groups, scope + "/" + size, index, Number(size));
  const bookmark: TableBookmark = { size, scope, page: page.controls.currentPage };
  return { size, setSize, page, bookmark };
}

export function HoldingsTable({ groups, total, account, table, ascending, onSort, onPosition, ...context }: TableContext & {
  groups: HoldingGroup[];
  total: string | null;
  account?: boolean;
  table: ReturnType<typeof useHoldingsTable>;
  ascending: boolean;
  onSort(): void;
  onPosition(key: string): void;
}) {
  const { currency, visible, onSource } = context;
  const { size, setSize, page } = table;
  const id = useId();
  const valueSort = <th aria-sort={visible ? ascending ? "ascending" : "descending" : undefined}>
    <VibeButton type="button" variant="text" size="compact" onClick={onSort} disabled={!visible}>
      市值 · {currency}{visible && (ascending ? " ↑" : " ↓")}
    </VibeButton></th>;
  return <section aria-label="持仓列表" {...page.listProps}>
    <div className="slim-table-wrap">
      <table className="slim-table" data-testid="asset-positions"><thead>
        <tr><th>资产</th>{account ? <><th>数量</th><th>成本价</th><th>浮盈亏</th>{valueSort}</> :
          <><th className="slim-sources">归属账户</th><th>数量</th><th>单价</th>{valueSort}<th>占比</th></>}</tr>
      </thead><tbody>
        {page.visibleItems.map(group => {
          const { key, label, description, holding, sources } = group;
          function visit() { if (holding) onPosition(key); else onSource(sources[0].id); }
          return <tr key={key} onClick={event => {
            if (!(event.target as Element).closest("button")) visit();
          }}>
            <td><div className="slim-asset-name">
              <VibeButton type="button" variant="text" size="compact" onClick={visit}>
                <strong>{label}</strong>{description && <small>{description}</small>}
              </VibeButton>
              <span className="slim-row-chevron" aria-hidden="true"><VibeIcon name="chevron" still /></span>
            </div></td>
            {account ? <PositionCells row={group} {...context} /> : <>
              <td className="slim-sources"><span className="slim-source-list">
                {sources.map(source => <span className="slim-source" key={source.id}>
                  <SourceSymbol source={source} /><span>{assetSourceDisplayName(source)}</span>
                </span>)}
              </span></td>
              <MarketCells row={group} total={total} visible={visible} />
            </>}
          </tr>;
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
  const { holding, price, value } = row;
  const quantity = "quantity" in row ? row.quantity : holding?.quantity;
  const ratio = visible && share(value, total);
  return <>
    <td className="slim-quantity">{!visible ? "••••••" : quantity == null ? "—" : formatAssetQuantity(quantity)}</td>
    <td>{!visible ? "••••••" : price != null && holding ?
      <AssetFinancialValue>{formatAssetUnitPrice(price, holding.assetClass)}</AssetFinancialValue> : "—"}</td>
    <td>{visible && value == null ? holding?.valuation.status === "unvalued" ? "未估值" : "无法折算" :
      <PositionAmount value={value} visible={visible} />}</td>
    <td>{ratio ? <div className="slim-share"><i><span style={{ width: ratio.width + "%" }} /></i>{ratio.label}</div> : "—"}</td>
  </>;
}
