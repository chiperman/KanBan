"use client";

import { VibeDisclosure } from "@/ui/vibe/vibe-disclosure";
import { LongbridgeConnectionSummary } from "@/ui/longbridge-connection-settings";

import { lazy, Suspense, useMemo, useState, useTransition } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { portfolioReturn } from "./portfolio-navigation";
import { WorkbenchPageHeader } from "@/ui/workbench-page-header";
import { AssetSourceRefreshButton } from "@/ui/asset-refresh-controls";
import { AssetSourceRecoveryAction } from "@/ui/asset-source-recovery";
import { sourceSummaryStatus, sourceSyncStatus } from "@/ui/asset-source-status";
import { type AssetTrendRange } from "@/ui/asset-trend-panel";
import { ManualRecordDeleteDialog } from "@/ui/manual-record-delete-dialog";
import { ManualAssetRecordCheck, ManualAssetRecordDialog } from "@/ui/manual-asset-record-dialog";
import { SourceBookRange } from "@/ui/investment-books/scope-dialogs";

import { assetSourceDefaultDisplayName, assetSourceDisplayName } from "@/domain/asset-source-display-name";
import {
  type InvestmentPerformanceCustomRange,
  type InvestmentPerformanceIntervalPreset,
} from "@/domain/investment-performance-trend";
import type {
  AssetExchangeRate,
  AssetPermission,
  ManualAssetRecord,
} from "@/server/ports";
import { SourceSymbol } from "./source-symbol";
import type { SourceAccountHistory } from "./asset-source-card/longbridge-account";
import { AssetSourceCard } from "@/ui/asset-source-card";
import type { SourceTrendFunding } from "@/domain/source-trend-funding";
import type { SourceTrendEntry } from "@/domain/daily-trend-observations";
import type { AssetSourceView } from "@/ui/asset-source-card/types";
import { useLongbridgeRealtime } from "@/ui/use-longbridge-realtime";
import type { ProfitColorScheme } from "@/ui/profit-color-scheme";
import { useWorkbenchDisplayPreferences } from "@/ui/workbench-display-preferences";
import { VibeButton, VibeLink } from "@/ui/vibe/vibe-button";
import { VibeStatusTag } from "@/ui/vibe/vibe-data-instrument";
import { SourceLifecycleActions } from "./source-lifecycle-actions";
import { VibeIcon } from "@/ui/vibe/vibe-icon";
import { VibeField } from "@/ui/vibe/vibe-field";
import { VibeNotice } from "@/ui/vibe/vibe-notice";
import { useSourceSettingDraft } from "@/ui/use-source-setting-draft";
import { AssetSourceCommandFeedback, useAssetSourceCommand } from "@/ui/asset-source-command";

type DetailSource = AssetSourceView & {
  permissions: AssetPermission[];
};

// 资产类别表单只服务手工来源，动态导入避免自动来源页面下载其代码。
const SourceManualAssetClassForm = lazy(() =>
  import("./source-manual-asset-class-form").then((module) => ({
    default: module.SourceManualAssetClassForm,
  })),
);

function permissionSummary(permissions: AssetPermission[]): string {
  const labels: Record<AssetPermission, string> = {
    account: "账户读取",
    positions: "持仓读取",
    "market-data": "行情读取",
    "public-address": "公开地址读取",
    trade: "交易权限",
    transfer: "划转权限",
    withdraw: "提现权限",
  };
  return permissions.map((permission) => labels[permission]).join("，");
}

function authorizationStatus(source: DetailSource): string {
  if (source.kind === "manual") return "无凭证手工来源";
  return source.lifecycle === "disconnected" ? "已断开" : "已连接（只读）";
}

function formatTime(value: string): string {
  return new Intl.DateTimeFormat("zh-CN", {
    timeZone: "Asia/Shanghai",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).format(new Date(value));
}

function SourceDisplayNameForm({ source }: { source: DetailSource }) {
  const {
    value: displayName,
    dirty,
    saved,
    setValue: setDisplayName,
    markSaved,
  } = useSourceSettingDraft(source.displayName ?? "", (value) => value.trim());
  const saving = useAssetSourceCommand();

  async function save() {
    if (!dirty) return;
    await saving.run(source.id, { action: "rename", displayName }, () => markSaved(displayName));
  }

  return (
    <form className="asset-source-detail__form" onSubmit={(event) => { event.preventDefault(); void save(); }}>
      <div className="asset-source-detail__form-row">
        <VibeField
          aria-describedby="source-display-name-hint"
          autoComplete="off"
          disabled={saving.blocked}
          fieldId="source-display-name"
          label="自定义名称"
          onChange={(event) => setDisplayName(event.target.value)}
          placeholder={assetSourceDefaultDisplayName(source)}
          value={displayName}
        />
        <VibeButton
          disabled={saving.blocked || !dirty}
          type="submit"
          variant="outline"
        >
          {saving.pending ? "正在保存…" : saving.refreshing ? "正在更新…" : "保存名称"}
        </VibeButton>
      </div>
      <p className="trend-note" id="source-display-name-hint">仅修改本看板中的显示名称。清空后恢复默认名称。</p>
      <div role="status">{saved ? <VibeNotice tone="success">{saving.refreshing ? "名称已保存，正在更新页面…" : "名称已保存。"}</VibeNotice> : null}</div>
      <AssetSourceCommandFeedback failure={saving.failure} onContinue={saving.continueAfterCheck} />
    </form>
  );
}

export function AssetSourceDetail({
  view = "overview",
  directory,
  initialUpdate = false,
  checkRecordDay,
  defaultCurrency,
  member,
  initialPreset = "all",
  initialCustomRange = null,
  firstDay,
  currentDay,
  history,
  funding,
  profitColorScheme,
  reportingExchangeRates,
  source,
}: {
  view?: "overview" | "manage";
  directory?: SourceAccountHistory | null;
  initialUpdate?: boolean;
  checkRecordDay?: string;
  defaultCurrency: ManualAssetRecord["currency"];
  member?: import("@/domain/source-investment-book").BookMember;
  initialPreset?: InvestmentPerformanceIntervalPreset;
  initialCustomRange?: InvestmentPerformanceCustomRange | null;
  firstDay?: string;
  currentDay: string;
  history: SourceTrendEntry[];
  funding: SourceTrendFunding[];
  profitColorScheme: ProfitColorScheme;
  reportingExchangeRates: AssetExchangeRate[];
  source: DetailSource;
}) {
  const {
    currency,
    showSensitiveInfo,
  } = useWorkbenchDisplayPreferences();
  const realtimeSources = useMemo(() => [source], [source]);
  const { liveSources, quotes: realtimeQuotes, sourceState } = useLongbridgeRealtime(realtimeSources);
  const [editingRecord, setEditingRecord] = useState<ManualAssetRecord | null | undefined>(
    initialUpdate && source.kind === "manual" ? undefined : null,
  );
  const [deletingRecord, setDeletingRecord] = useState<ManualAssetRecord | null>(
    null,
  );
  const preset = initialPreset;
  const customRange = initialCustomRange;
  const router = useRouter();
  const destructiveOperation = useAssetSourceCommand();
  const [rangePending, startRangeTransition] = useTransition();
  function navigateRange(value: InvestmentPerformanceIntervalPreset, range: InvestmentPerformanceCustomRange | null) {
    const params = new URLSearchParams({interval:value});
    if (range) { params.set("from", range.startDay); params.set("to", range.endDay); }
    if (fromDirectory) params.set("returnTo", "/asset-sources");
    startRangeTransition(() => router.push("/asset-sources/" + encodeURIComponent(source.id) + "?" + params, {scroll:false}));
  }

  const name = assetSourceDisplayName(source);
  const params = useSearchParams();
  const returnTo = portfolioReturn(params.get("returnTo"), "/assets?source=" + encodeURIComponent(source.id));
  const fromDirectory = returnTo === "/asset-sources";
  const path = "/asset-sources/" + encodeURIComponent(source.id);
  const backParams = new URLSearchParams();
  for (const key of ["interval", "from", "to"]) {
    const value = params.get(key);
    if (value) backParams.set(key, value);
  }
  if (fromDirectory) backParams.set("returnTo", "/asset-sources");
  const manage = path + "?view=manage&returnTo=" + encodeURIComponent(path + (backParams.size ? "?" + backParams : ""));
  const manual = source.kind === "manual";
  const deleteImpact = (manual ? "手工余额记录" :
    "本机连接、余额与持仓快照" + (source.kind === "longbridge" ? "、长桥日结归档" : "")) +
    "、全部来源历史及范围引用将永久删除。含此来源的组合日结会一并移除，相关区间收益可能无法计算。保留匿名账本调整。";
  const status = sourceSummaryStatus(source);
  const syncNotice = sourceSyncStatus(source);
  const trendRange: AssetTrendRange = {
    preset, customRange, currentDay, firstDay,
    pending: rangePending, onChange: navigateRange,
  };

  return (
    <>
      {view === "overview" ? (
        <>
          <header className="source-account-heading">
            <VibeLink variant="text" size="compact" href={fromDirectory ? "/asset-sources" : "/assets"}
              aria-label={fromDirectory ? "返回来源管理" : "返回资产"}>
              <VibeIcon name="arrow-left" />{fromDirectory ? "来源管理" : "资产"}
            </VibeLink>
            <span aria-hidden="true">/</span>
            <h1><SourceSymbol source={source} />{name}</h1>
            {directory && <VibeStatusTag tone={status.tone}>{status.label}</VibeStatusTag>}
            <div className="source-account-heading__actions">
              {manual ? (
                <VibeButton
                  className="manual-asset-record-button"
                  onClick={() => setEditingRecord(undefined)}
                  type="button"
                  variant="outline"
                >
                  <VibeIcon name="plus" />
                  <span>更新余额</span>
                </VibeButton>
              ) : source.lifecycle !== "disconnected" ? (
                <AssetSourceRefreshButton sourceId={source.id} sourceName={name} />
              ) : null}
              <VibeLink variant="outline" href={manage}><VibeIcon name="sliders" />账户设置</VibeLink>
            </div>
          </header>
        </>
      ) : (
        <section className="asset-source-detail__header">
          <WorkbenchPageHeader
            title={name + " · 账户设置"}
            backLink={{ href: returnTo, label: fromDirectory ? "返回来源管理" : "返回账户详情" }}
          />
        </section>
      )}
      {view === "overview" ? <section aria-label="账户分析" className="asset-source-detail__analysis">
        {manual && checkRecordDay ? <ManualAssetRecordCheck sourceId={source.id} sourceName={name} day={checkRecordDay} records={source.manualRecords ?? []} /> : null}
        {member && !directory ? <p className="trend-note">本来源提供资产余额。<VibeLink href={`/performance?book=${member.bookId}`} variant="text">查看账本的本金与收益</VibeLink></p> : null}
        {directory && syncNotice && <VibeNotice tone={syncNotice.tone}>{syncNotice.label}</VibeNotice>}
        <AssetSourceCard
          directory={directory}
          realtimeQuotes={realtimeQuotes.get(source.id)}
          realtimeState={sourceState(source.id)}
          trendRange={manual && !firstDay ? null : trendRange}
          totalAnimationKey={source.kind === "longbridge" ? source.snapshot.syncedAt : undefined}
          assetScopeHref={source.kind.startsWith("evm-watch-")
            ? `/asset-sources/${encodeURIComponent(source.id)}/settings`
            : undefined}
          history={history}
          funding={funding}
          onEditRecord={setEditingRecord}
          onDeleteRecord={(record) => {
            if (destructiveOperation.clearFailure()) setDeletingRecord(record);
          }}
          profitColorScheme={profitColorScheme}
          reportingCurrency={currency}
          reportingExchangeRates={reportingExchangeRates}
          showSensitiveInfo={showSensitiveInfo}
          source={liveSources[0]}
        />
        {member && directory && <VibeLink href={`/performance?book=${member.bookId}`} variant="text">查看账本的本金与收益</VibeLink>}
      </section> : <div className="asset-source-detail__settings">
        <section aria-labelledby="source-identity-heading" className="asset-source-detail__setting-section">
          <h2 id="source-identity-heading">基本信息</h2>
          <div className="asset-source-detail__setting-content">
            <dl>
              <div>
                <dt>来源类型</dt>
                <dd>{manual ? "手工资产记录" : source.kind.startsWith("evm-watch-") ? "观察钱包" : "自动账户"}</dd>
              </div>
            </dl>
            <SourceDisplayNameForm key={source.id} source={source} />
            {manual ? (
              <Suspense fallback={null}>
                <SourceManualAssetClassForm
                  key={source.id}
                  manualAssetClass={source.manualAssetClass ?? null}
                  sourceId={source.id}
                />
              </Suspense>
            ) : null}
            {member ? <SourceBookRange member={member} currentDay={currentDay} /> : null}
            <VibeDisclosure className="asset-source-detail__disclosure" summary="来源标识">
<p>{source.label.replace(/\s+[·・]\s+/g, "，")}</p>
            </VibeDisclosure>
          </div>
        </section>

        {!manual ? (
          <section aria-labelledby="source-connection-heading" className="asset-source-detail__setting-section">
            <h2 id="source-connection-heading">连接与授权</h2>
            <div className="asset-source-detail__setting-content">
              <VibeStatusTag tone={source.lifecycle === "disconnected" ? "muted" : "success"}>
                {authorizationStatus(source)}
              </VibeStatusTag>
              {syncNotice ? <VibeNotice
                actions={syncNotice.tone === "error" ? (
                  <AssetSourceRecoveryAction hideManageLink source={{ ...source, displayName: name }} />
                ) : null}
                tone={syncNotice.tone}
              >
                <p role={syncNotice.tone === "error" ? "alert" : "status"}>{syncNotice.label}</p>
              </VibeNotice> : null}
              {source.kind === "longbridge" ? (
                <LongbridgeConnectionSummary
                  sourceId={source.id}
                  permissions={permissionSummary(source.permissions)}
                  lastAttemptLabel={formatTime(source.sync.lastAttemptAt)}
                />
              ) : <>
                <dl>
                  <div><dt>只读权限</dt><dd>{permissionSummary(source.permissions)}</dd></div>
                  <div><dt>最近同步尝试</dt><dd>{formatTime(source.sync.lastAttemptAt)}</dd></div>
                </dl>
                <div className="asset-source-detail__metadata-actions">
                  <VibeLink
                    href={`/asset-sources/${encodeURIComponent(source.id)}/reauthorize`}
                    variant="outline"
                  >
                    {source.kind.startsWith("evm-watch-") ? "管理公开地址" : "重新授权"}
                  </VibeLink>
                  {source.kind.startsWith("evm-watch-") ? (
                    <VibeLink
                      href={`/asset-sources/${encodeURIComponent(source.id)}/settings`}
                      variant="outline"
                    >
                      管理资产范围
                    </VibeLink>
                  ) : null}
                </div>
              </>}
            </div>
          </section>
        ) : null}

        <SourceLifecycleActions key={source.id} sourceId={source.id} name={name} hideConnectionAction={manual}
          disconnected={source.lifecycle === "disconnected"} operation={destructiveOperation}
          disconnectImpact="暂停后续同步，保留连接信息、最近快照和历史。已计入的余额仍计入总资产。"
          deleteImpact={deleteImpact} />
      </div>}

      {view === "overview" && !deletingRecord ? (
        <AssetSourceCommandFeedback failure={destructiveOperation.failure} focusRecoveryOnMount onContinue={destructiveOperation.continueAfterCheck} />
      ) : null}

      {manual && editingRecord !== null ? <ManualAssetRecordDialog sourceId={source.id} sourceName={name}
        member={member}
        currentDay={currentDay}
        defaultCurrency={defaultCurrency}
        records={source.manualRecords ?? []}
        record={editingRecord}
        onClose={() => setEditingRecord(null)} /> : null}

      {manual && deletingRecord ? (
        <ManualRecordDeleteDialog
          operation={destructiveOperation}
          onClose={() => setDeletingRecord(null)}
          record={deletingRecord}
          source={source}
        />
      ) : null}
    </>
  );
}
