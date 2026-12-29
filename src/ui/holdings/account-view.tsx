import { Popover, PopoverContent, PopoverTrigger } from "@ui-sdk/react/popover";
import { useState, type ReactNode } from "react";
import { assetSourceDisplayName } from "@/domain/asset-source-display-name";
import type { WorkbenchSource } from "@/domain/asset-sources";
import { useAccountHistory } from "./use-account-history";
import { balanceReview, defaultManualAssetRecordCurrency, type ManualAssetRecord } from "@/domain/manual-asset-records";
import type { BookMember } from "@/domain/source-investment-book";
import type { ReportingCurrency } from "@/domain/valuation";
import { formatAssetAmount } from "../asset-price-display";
import type { AssetSourceView } from "../asset-source-card/types";
import { AssetSourceTrend, type AccountTrendState } from "../asset-source-card/source-trend";
import { ManualAssetHistory } from "../asset-source-card/manual-asset-history";
import { useAssetTrendRange } from "../asset-trend-panel";
import { BalanceReview } from "../balance-review";
import { ManualAssetRecordDialog } from "../manual-asset-record-dialog";
import { useManualRecordDeletion } from "../manual-record-delete-dialog";
import type { ProfitColorScheme } from "../profit-color-scheme";
import { formatShanghaiShortDateTime } from "../shanghai-date-time";
import { SourceSymbol } from "../source-symbol";
import { TzzbBalances } from "../tzzb-balances";
import { isLocalTzzbSource } from "../tzzb-sources";
import { sourceRecoveryAction, sourceSyncStatus } from "../asset-source-status";
import { VibeNotice } from "../vibe/vibe-notice";
import { VibeButton, VibeButtonSurface, VibeLink } from "../vibe/vibe-button";
import { VibeSearchField } from "../vibe/vibe-field";
import { VibeIcon } from "../vibe/vibe-icon";
import { categoryOf } from "./model";
import { PositionAmount } from "./table";

export function AccountView({ source, sources, members, currentDay, visible, scheme, currency, snapshot, manualRecords,
  total, share, trendHistory, trend, onTrendChange, count, onSource, children }: {
  trend?: AccountTrendState;
  onTrendChange(next: AccountTrendState): void;
  count: number;
  trendHistory?: AssetSourceView["trendHistory"];
  source: WorkbenchSource;
  sources: WorkbenchSource[];
  members: BookMember[];
  currentDay: string;
  visible: boolean;
  scheme: ProfitColorScheme;
  currency: ReportingCurrency;
  snapshot: WorkbenchSource[];
  manualRecords: ManualAssetRecord[];
  total?: string;
  share?: string;
  onSource(id: string): void;
  children: ReactNode;
}) {
  const [search, setSearch] = useState("");
  const filtered = sources.filter(row => assetSourceDisplayName(row).toLowerCase().includes(search.trim().toLowerCase()));
  const [editing, setEditing] = useState<ManualAssetRecord | null | undefined>(null);
  const deletion = useManualRecordDeletion(sources, manualRecords);
  const records = manualRecords.filter(row => row.sourceId === source.id);
  const latest = records[0];
  const firstDay = [records.at(-1)?.day, trendHistory?.firstDay].filter(Boolean).sort()[0];
  const manual = source.kind === "manual";
  const tzzb = isLocalTzzbSource(source) ? source : null;
  const tzzbStatus = tzzb ? sourceSyncStatus(source) : null;
  const tzzbRecovery = tzzbStatus ? sourceRecoveryAction(source) : null;
  const { data, retry } = useAccountHistory(manual || tzzb ? null : source.id, snapshot);
  const history = data && "history" in data ? data.history : [];
  const name = assetSourceDisplayName(source);
  const review = visible && balanceReview(records);
  const range = useAssetTrendRange(trend ?? { preset: manual ? "all" : "1m", customRange: null });
  const heading = <>
    <div className="slim-actions">
      <h1><SourceSymbol source={source} />{name}</h1>
      <Popover>
        <PopoverTrigger render={<VibeButtonSurface size="compact" variant="text">切换账户<VibeIcon name="chevron" /></VibeButtonSurface>} />
        <PopoverContent className="source-selector account-switcher" aria-label="切换账户" side="bottom" align="start" sideOffset={8} collisionPadding={12}>
          <VibeSearchField fieldId="account-source-query" label="搜索账户" hideLabel placeholder="搜索账户" value={search} onValueChange={setSearch} />
          <div className="source-options">{filtered.map(row => <VibeButton type="button" variant="text" key={row.id} title={assetSourceDisplayName(row)} aria-pressed={row.id === source.id}
            onClick={() => { if (row.id !== source.id) { setEditing(null); onSource(row.id); } }}>
            <SourceSymbol source={row} /><span>{assetSourceDisplayName(row)}<small>{categoryOf(row)}{row.lifecycle === "disconnected" && " · 已断开"}</small></span>
            {row.id === source.id && <VibeIcon name="check" still />}
          </VibeButton>)}
          {!filtered.length && <p className="slim-empty">没有匹配的账户</p>}</div>
        </PopoverContent>
      </Popover>
    </div>
    {manual && <VibeButton type="button" variant="outline" onClick={() => setEditing(undefined)}>
      <VibeIcon name="plus" />更新余额</VibeButton>}
  </>;
  return <div className="slim-account slim-section slim-enter">
      {tzzb ? <>
        {tzzbStatus && tzzbRecovery && <VibeNotice role="alert" tone={tzzbStatus.tone}
          actions={tzzbRecovery.href
            ? <VibeLink href={tzzbRecovery.href} variant="text" size="compact">{tzzbRecovery.label}</VibeLink>
            : undefined}>
          {tzzbStatus.label}
        </VibeNotice>}
        <TzzbBalances account={tzzb} attemptAt={Date.parse(source.sync.lastAttemptAt)} />
        {children}
        <small>本地展示已替代手工 A 股余额，未改动历史记录或收益账本。</small>
      </> : <AssetSourceTrend source={manual ? { ...source, manualRecords: records, trendHistory } : source} history={history}
        range={{ ...range, currentDay, firstDay: manual ? firstDay : history[0]?.day }}
        reportingCurrency={manual && latest ? latest.currency : currency} showSensitiveInfo={visible} formatAmount={formatAssetAmount}
        historyStatus={!data ? <p className="trend-note" role="status">正在读取余额走势…</p> :
          "error" in data ? <p className="trend-note" role="alert">{data.error}
            <VibeButton variant="text" size="compact" type="button" onClick={retry}>重试</VibeButton></p> : null}
        account={{ heading, trend, onTrendChange, count: manual ? records.length : count, latest: manual ? latest?.amount : total, share,
          conversion: latest && latest.currency !== currency && visible &&
            <small>≈ <PositionAmount visible value={total ?? null} unit={currency} /></small>,
          updated: manual ? latest?.day : formatShanghaiShortDateTime(source.sync.lastSuccessfulAt),
          updateLabel: manual ? "最近记录" : source.lifecycle === "disconnected" ? "已断开 · 最后同步" :
            source.sync.status === "expired" ? "上次成功同步" : "同步于",
          holdings: !manual && children,
          records: manual ? interaction => <div className="assets-manual">
            {review && <BalanceReview record={review} name={name} />}
            <ManualAssetHistory interaction={interaction} profitColorScheme={scheme}
              source={{ ...source, manualRecords: records }} reviewDay={review ? review.day : undefined}
              detailed showSensitiveInfo={visible} formatAmount={formatAssetAmount}
              onDeleteRecord={deletion.open} deleteDisabled={deletion.blocked} onEditRecord={setEditing} />
          </div> : undefined }} />}
      {manual && editing !== null && <ManualAssetRecordDialog sourceId={source.id} sourceName={name}
        currentDay={currentDay} defaultCurrency={defaultManualAssetRecordCurrency(records)} records={records} record={editing}
        member={members.find(member => member.sourceId === source.id)} onClose={() => setEditing(null)} />}
      {visible && deletion.dialog}
  </div>;
}
