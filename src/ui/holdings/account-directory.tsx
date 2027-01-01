import { LocalCard, type LocalAccount } from "./tzzb";
import { assetSourceDisplayName } from "@/domain/asset-source-display-name";
import type { WorkbenchSource } from "@/domain/asset-sources";
import type { ManualAssetRecord } from "@/domain/manual-asset-records";
import type { ReportingCurrency } from "@/domain/valuation";
import { SourceSymbol } from "../source-symbol";
import { VibeButton } from "../vibe/vibe-button";
import { VibeIcon } from "../vibe/vibe-icon";
import { categoryOf, share, type HoldingGroup } from "./model";
import { PositionAmount } from "./table";

export function AccountDirectory({ sources, local, query, groups, manualRecords, totals, total, currency, visible, onSource }: {
  sources: WorkbenchSource[];
  local: LocalAccount[];
  query: string;
  groups: HoldingGroup[];
  manualRecords: ManualAssetRecord[];
  totals: Map<string, string>;
  total: string | null;
  currency: ReportingCurrency;
  visible: boolean;
  onSource(id: string): void;
}) {
  const rows = sources.filter(source =>
    [assetSourceDisplayName(source), categoryOf(source)].join(" ").toLowerCase().includes(query.trim().toLowerCase()));
  const count = rows.length + local.length;
  const counts = new Map<string, number>();
  for (const group of groups) {
    for (const { id } of group.sources) counts.set(id, (counts.get(id) ?? 0) + 1);
  }
  return <section className="slim-section">
    <h2>{query.trim() ? "匹配账户" : "全部账户"} <small>{count} 个</small></h2>
    <div className="account-directory">
      {rows.map(source => {
        const value = totals.get(source.id) ?? null;
        const ratio = visible && source.portfolio?.included !== false && share(value, total);
        const latest = source.kind === "manual" && manualRecords.find(record => record.sourceId === source.id);
        return <VibeButton type="button" key={source.id} wrap onClick={() => onSource(source.id)}>
          <span className="slim-actions"><SourceSymbol source={source} /><strong>{assetSourceDisplayName(source)}</strong>
            <small>{categoryOf(source)}</small><VibeIcon name="arrow-right" /></span>
          <span><PositionAmount value={value} visible={visible} unit={currency} /></span>
          <small>{source.kind === "manual" ? latest ? `最近记录 ${latest.day}` : "暂无余额记录" :
            `${counts.get(source.id) ?? 0} 项持仓`}
            {source.portfolio?.included === false && " · 未计入总资产"}
            {ratio && ` · 占总资产 ${ratio.label}`}
            {source.lifecycle === "disconnected" ? (source.kind === "manual" ? " · 已停用" : " · 已断开") : source.sync.status === "expired" && " · 沿用上次同步"}
          </small>
        </VibeButton>;
      })}
      {local.map(row => <LocalCard key={row.account.key} row={row} visible={visible}
        visit={() => onSource("tzzb:" + row.account.key)} />)}
    </div>
    {!count && <p className="slim-empty" role="status">没有匹配的账户</p>}
  </section>;
}
