import { useState, type ReactNode } from "react";
import { assetSourceDisplayName } from "@/domain/asset-source-display-name";
import type { WorkbenchSource } from "@/domain/asset-sources";
import { useAccountHistory } from "./use-account-history";
import { defaultManualAssetRecordCurrency, type ManualAssetRecord } from "@/domain/manual-asset-records";
import type { BookMember } from "@/domain/source-investment-book";
import type { ReportingCurrency } from "@/domain/valuation";
import { formatAssetAmount } from "../asset-price-display";
import type { AssetSourceView } from "../asset-source-card/types";
import { AssetSourceTrend } from "../asset-source-card/source-trend";
import { ManualAssetHistory } from "../asset-source-card/manual-asset-history";
import { useAssetTrendRange } from "../asset-trend-panel";
import { balanceReview, BalanceReview } from "../balance-review";
import { ManualAssetRecordDialog } from "../manual-asset-record-dialog";
import { useManualRecordDeletion } from "../manual-record-delete-dialog";
import type { ProfitColorScheme } from "../profit-color-scheme";
import { formatShanghaiShortDateTime } from "../shanghai-date-time";
import { SourceSymbol } from "../source-symbol";
import { VibeButton } from "../vibe/vibe-button";
import { VibeSearchField } from "../vibe/vibe-field";
import { VibeIcon } from "../vibe/vibe-icon";
import { categoryOf } from "./model";
import { PositionAmount } from "./table";
import { LongbridgeTradePanel } from "./longbridge-trade-panel";
import { useLongbridgeTradeDays } from "../longbridge-trade-requests";

export function AccountView({ source, sources, members, currentDay, visible, scheme, currency, snapshot, manualRecords,
  total, share, trendHistory, onSource, onSymbol, children }: {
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
  onSymbol?(symbol: string): void;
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
  const connectedLongbridge = !manual && source.kind === "longbridge" && source.lifecycle !== "disconnected";
  const tradeDays = useLongbridgeTradeDays(connectedLongbridge && visible ? source.id : null);
  const { data, retry } = useAccountHistory(manual ? null : source.id, snapshot);
  const history = data && "history" in data ? data.history : [];
  const name = assetSourceDisplayName(source);
  const review = visible && balanceReview(records);
  const autoRange = useAssetTrendRange();
  const manualRange = useAssetTrendRange({ preset: "all", customRange: null });
  const heading = <>
    <h1><SourceSymbol source={source} />{name}</h1>
    {manual && <VibeButton type="button" variant="outline" onClick={() => setEditing(undefined)}>
      <VibeIcon name="plus" />更新余额</VibeButton>}
  </>;
  const tradeStatus = !connectedLongbridge || !visible ? undefined :
    tradeDays.error ? <p className="trend-note" role="alert">{tradeDays.error}
      <VibeButton type="button" variant="text" size="compact" onClick={tradeDays.retry}>重试</VibeButton></p> :
    tradeDays.loading && tradeDays.days.length === 0 ? <p className="trend-note" role="status">正在读取历史成交…</p> :
    tradeDays.sync?.refreshFailed ? <p className="trend-note" role="status">
      成交记录更新失败，沿用上次结果（{formatShanghaiShortDateTime(tradeDays.sync.lastSuccessfulAt ?? tradeDays.sync.lastAttemptAt ?? "")}）。
      <VibeButton type="button" variant="text" size="compact" onClick={tradeDays.retry}>重试</VibeButton></p> : undefined;
  return <div className="slim-account">
    <aside aria-label="切换来源">
      <VibeSearchField fieldId="account-source-query" label="搜索来源" hideLabel placeholder="搜索来源" value={search} onValueChange={setSearch} />
      <div>{filtered.map(row => <VibeButton type="button" variant="text" key={row.id} title={assetSourceDisplayName(row)} aria-pressed={row.id === source.id}
        onClick={() => { if (row.id !== source.id) { setEditing(null); onSource(row.id); } }}>
        <SourceSymbol source={row} /><span>{assetSourceDisplayName(row)}<small>{categoryOf(row)}{row.lifecycle === "disconnected" && " · 已断开"}</small></span>
        {row.id === source.id && <VibeIcon name="check" still />}
      </VibeButton>)}
      {!filtered.length && <p className="slim-empty">没有匹配的来源</p>}</div>
    </aside>
    <div className="slim-section slim-enter" key={source.id}>
      <AssetSourceTrend source={manual ? { ...source, manualRecords: records, trendHistory } : source} history={history}
        range={{ ...(manual ? manualRange : autoRange), currentDay, firstDay: manual ? firstDay : history[0]?.day }}
        reportingCurrency={manual && latest ? latest.currency : currency} showSensitiveInfo={visible} formatAmount={formatAssetAmount}
        historyStatus={!data ? <p className="trend-note" role="status">正在读取余额走势…</p> :
          "error" in data ? <p className="trend-note" role="alert">{data.error}
            <VibeButton variant="text" size="compact" type="button" onClick={retry}>重试</VibeButton></p> : null}
        account={{ heading, latest: manual ? latest?.amount : total, share,
          conversion: manual ? latest && <small>截至 {latest.day}{latest.currency !== currency && visible &&
            <>　≈ <PositionAmount visible value={total ?? null} unit={currency} /></>}</small> :
            <small>{source.lifecycle === "disconnected" ? "已断开" : source.sync.status === "expired" ? "上次成功同步" : "同步于"} {formatShanghaiShortDateTime(source.sync.lastSuccessfulAt)}</small>,
          holdings: !manual && children,
          trades: connectedLongbridge ? {
            days: tradeDays.days,
            status: tradeStatus,
            render: ({ day, onDayChange }) => <LongbridgeTradePanel source={source} visible={visible}
              focusDay={day} onFocusDay={onDayChange} onSymbol={onSymbol} />,
          } : undefined,
          records: manual ? interaction => <div className="assets-manual">
            {review && <BalanceReview record={review} name={name} />}
            <ManualAssetHistory interaction={interaction} profitColorScheme={scheme}
              source={{ ...source, manualRecords: records }} reviewDay={review ? review.day : undefined}
              detailed showSensitiveInfo={visible} formatAmount={formatAssetAmount}
              onDeleteRecord={deletion.open} deleteDisabled={deletion.blocked} onEditRecord={setEditing} />
          </div> : undefined }} />
      {manual && editing !== null && <ManualAssetRecordDialog sourceId={source.id} sourceName={name}
        currentDay={currentDay} defaultCurrency={defaultManualAssetRecordCurrency(records)} records={records} record={editing}
        member={members.find(member => member.sourceId === source.id)} onClose={() => setEditing(null)} />}
      {visible && deletion.dialog}
    </div>
  </div>;
}
