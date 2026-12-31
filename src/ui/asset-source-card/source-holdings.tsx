"use client";

import { useId, useMemo, useState } from "react";
import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from "@ui-sdk/react/collapsible";

import type { AssetHolding } from "@/server/ports";
import { supportsLongbridgeCandlesticks } from "@/domain/longbridge-symbols";
import { AssetProductCoverage } from "@/ui/asset-product-coverage";
import { createHoldingSearch } from "@/ui/asset-holding-display";
import type { ProfitColorScheme } from "@/ui/profit-color-scheme";
import { VibeButtonSurface } from "@/ui/vibe/vibe-button";
import { VibeCheckbox } from "@/ui/vibe/vibe-choice-control";
import { VibeSearchField } from "@/ui/vibe/vibe-field";
import { VibeSegmentedBar, VibeStatusTag } from "@/ui/vibe/vibe-data-instrument";
import { VibeNotice } from "@/ui/vibe/vibe-notice";
import { useTablePagination, VibeTablePagination } from "@/ui/vibe/vibe-table-pagination";
import { formatShanghaiDateTime } from "@/ui/shanghai-date-time";
import { sourceSyncStatus } from "@/ui/asset-source-status";
import { HoldingDetailRow } from "./holding-detail-row";
import { assetSourceHoldingsModel } from "./holdings-model";
import { SourceCashBalances } from "./source-cash-balances";
import { UnreadableEvmAssets } from "./unreadable-evm-assets";
import type { AssetSourceView } from "./types";

export function AssetSourceHoldings({
  source,
  holdingKeys,
  onShowCandlesticks,
  assetScopeHref,
  profitColorScheme,
  showSensitiveInfo,
  formatAmount,
  formatDisplayMoney,
  formatDisplayPrice,
}: {
  source: AssetSourceView;
  holdingKeys: ReadonlyMap<AssetHolding, string>;
  onShowCandlesticks?: (key: string) => void;
  assetScopeHref?: string;
  profitColorScheme: ProfitColorScheme;
  showSensitiveInfo: boolean;
  formatAmount: (value: string) => string;
  formatDisplayMoney: (value: string, currency: string) => string | null;
  formatDisplayPrice: (
    value: string,
    currency: string,
    assetClass: AssetHolding["assetClass"],
  ) => string | null;
}) {
  const searchId = useId();
  const sync = sourceSyncStatus(source);
  const [search, setSearch] = useState("");
  const [hideSmallCryptoHoldings, setHideSmallCryptoHoldings] = useState(true);
  const [holdingsDetailExpanded, setHoldingsDetailExpanded] = useState(true);
  const {
    cashBalances,
    compactProfitColumns,
    hiddenSmallHoldingCount,
    quoteUnavailableCount,
    showPlatformProfit,
    supportsProductCoverage,
    supportsSmallHoldingFilter,
    unvaluedCount,
    unreadableEvmTokens,
    valuationAriaLabel,
    valuationCaption,
    valuationSegments,
    visibleHoldings,
  } = useMemo(
    () => assetSourceHoldingsModel({ source, holdingKeys, showSensitiveInfo, hideSmallCryptoHoldings }),
    [source, holdingKeys, showSensitiveInfo, hideSmallCryptoHoldings],
  );
  const query = search.trim();
  const results = useMemo(() => {
    if (!query) return visibleHoldings;
    const matches = createHoldingSearch(query);
    return visibleHoldings.filter(holding => matches(holding, source));
  }, [query, source, visibleHoldings]);
  const pagination = useTablePagination(results, JSON.stringify([hideSmallCryptoHoldings, query]));
  const showCount = pagination.controls.pageCount === 1 &&
    (!query || (holdingsDetailExpanded && results.length > 0));
  return (
    <>
      {supportsProductCoverage ? (
        <AssetProductCoverage
          coverage={source.snapshot.coverage}
          sourceKind={source.kind}
        />
      ) : null}
      {source.kind !== "longbridge" && <SourceCashBalances
        balances={cashBalances}
        showSensitiveInfo={showSensitiveInfo}
        formatAmount={formatAmount}
      />}
      <div className="source-meter">
        <VibeSegmentedBar
          ariaLabel={valuationAriaLabel}
          cells={visibleHoldings.length}
          compact
          segments={valuationSegments}
          total={visibleHoldings.length}
          varySegmentOpacity={false}
        />
      </div>
      <p className="source-meter-caption">
        <span>{visibleHoldings.length} 项持仓</span>
        <span className={unvaluedCount > 0 ? "is-incomplete" : undefined}>
          {valuationCaption}
        </span>
      </p>
      {supportsSmallHoldingFilter ? (
        <label className="crypto-small-holding-filter">
          <VibeCheckbox
            checked={hideSmallCryptoHoldings}
            onCheckedChange={(checked) => setHideSmallCryptoHoldings(checked === true)}
          />
          <span>
            隐藏低于 1 的持仓
            {hideSmallCryptoHoldings && hiddenSmallHoldingCount > 0
              ? `（已隐藏 ${hiddenSmallHoldingCount} 项）`
              : ""}
          </span>
        </label>
      ) : null}
      <Collapsible
        render={<section />}
        aria-label={`${source.label} ${source.kind === "longbridge" ? "证券持仓明细" : "持仓明细"}`}
        className="asset-holdings-disclosure"
        open={holdingsDetailExpanded}
        onOpenChange={setHoldingsDetailExpanded}
      >
        <CollapsibleTrigger
          aria-label={`${holdingsDetailExpanded ? "收起" : "展开"}${source.kind === "longbridge" ? "证券持仓明细" : "持仓明细"}`}
          className="asset-holdings-detail-toggle"
          data-testid="asset-holdings-detail-toggle"
          render={<VibeButtonSurface variant="text">
            <span className="asset-holdings-detail-toggle__title">
              {source.kind === "longbridge" ? "证券持仓明细" : "持仓明细"}
            </span>
          </VibeButtonSurface>}
        />
        <CollapsiblePanel className="asset-holdings-detail" data-testid="asset-holdings-detail" keepMounted>
          {visibleHoldings.length > 0 || hiddenSmallHoldingCount > 0 ? (
            <VibeSearchField
              fieldId={searchId}
              label="搜索本来源持仓"
              hideLabel
              placeholder="搜索名称、代码或产品"
              value={search}
              onValueChange={setSearch}
            />
          ) : null}
          {results.length === 0 ? (
            <p
              className="trend-empty"
              data-testid="asset-holdings-search-empty"
              role="status"
            >
              {visibleHoldings.length > 0 ? "无匹配持仓" : hiddenSmallHoldingCount > 0 ? "持仓已按金额筛选" : "暂无持仓"}
            </p>
          ) : (
            <div className="asset-table-wrap" {...pagination.listProps}>
              <table className="asset-table vibe-data-table" data-vibe-component="data-table">
                <thead>
                  <tr>
                    <th>名称</th>
                    {compactProfitColumns ? (
                      <>
                        <th>市值/数量</th>
                        <th>现价/成本</th>
                        <th>当日盈亏</th>
                        <th>持仓盈亏</th>
                      </>
                    ) : (
                      <>
                        <th>数量</th>
                        <th>现价</th>
                        <th>持仓市值</th>
                        <th>成本价</th>
                        {showPlatformProfit ? <th>平台盈亏（来源提供）</th> : null}
                        <th>浮动盈亏</th>
                        <th>盈亏率</th>
                      </>
                    )}
                  </tr>
                </thead>
                <tbody>
                  {pagination.visibleItems.map((holding) => (
                    <HoldingDetailRow
                      key={holdingKeys.get(holding)}
                      holdingKey={holdingKeys.get(holding)!}
                      holding={holding}
                      onShowCandlesticks={
                        source.kind === "longbridge" &&
                        holding.assetClass === "securities" &&
                        supportsLongbridgeCandlesticks(holding.symbol)
                          ? onShowCandlesticks
                          : undefined
                      }
                      profitColorScheme={profitColorScheme}
                      showPlatformProfit={showPlatformProfit}
                      compactProfitColumns={compactProfitColumns}
                      showSensitiveInfo={showSensitiveInfo}
                      formatDisplayMoney={formatDisplayMoney}
                      formatDisplayPrice={formatDisplayPrice}
                    />
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {pagination.controls.pageCount > 1 ? (
            <div className="asset-holdings-pagination">
              <VibeTablePagination label={`${source.label}持仓明细分页`} pagination={pagination.controls} />
            </div>
          ) : null}
        </CollapsiblePanel>
      </Collapsible>
      <UnreadableEvmAssets
        sourceId={source.id}
        tokens={unreadableEvmTokens}
        assetScopeHref={assetScopeHref}
      />
      <div className="asset-source-footer">
        <div className="asset-source-footer__meta">
          {showCount ? (
            <p className="asset-source-footer__count" role="status">
              {query ? "找到" : "共"} {results.length} 项持仓
            </p>
          ) : null}
          <p className="asset-updated">
            <span>{source.kind === "longbridge" ? "资产同步时间" : "最后更新"}</span>
            <time dateTime={source.snapshot.syncedAt}>
              {formatShanghaiDateTime(source.snapshot.syncedAt)}
            </time>
          </p>
        </div>
        {unvaluedCount > 0 || quoteUnavailableCount > 0 || source.lifecycle === "disconnected" || source.sync.status === "expired" ? (
          <div className="asset-source-footer__statuses">
            {unvaluedCount > 0 ? (
              <VibeStatusTag className="asset-sync-status" tone="error">
                含 {unvaluedCount} 项未估值资产
              </VibeStatusTag>
            ) : null}
            {quoteUnavailableCount > 0 ? (
              <VibeStatusTag className="asset-sync-status" tone="muted">
                {quoteUnavailableCount} 项持仓行情未接入，账户总额已包含
              </VibeStatusTag>
            ) : null}
            {source.lifecycle === "disconnected" ? (
              <VibeStatusTag className="asset-sync-status" tone="muted">
                已断开 · 历史数据保留
              </VibeStatusTag>
            ) : source.sync.status === "expired" ? (
              <VibeStatusTag className="asset-sync-status" tone="warning">
                过期数据
              </VibeStatusTag>
            ) : null}
          </div>
        ) : null}
        {sync?.tone === "error" ? (
          <VibeNotice className="asset-sync-error" role="alert" tone="error">
            {sync.label}
          </VibeNotice>
        ) : null}
      </div>
    </>
  );
}
