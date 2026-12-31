"use client";

import { useEffect, useMemo, useState } from "react";

import { hasPortfolioSnapshot } from "@/domain/asset-sources";
import { assetSourceKindMetadata } from "@/domain/asset-source-kinds";
import { availableSourceTotal } from "@/domain/evm-token-preferences";
import {
  convertCurrencyAmount,
  sourceReportingConversionRates,
  type ReportingCurrency,
} from "@/domain/valuation";
import type { AssetTrendRange } from "@/ui/asset-trend-panel";
import type {
  AssetExchangeRate,
  AssetHolding,
  ManualAssetRecord,
} from "@/server/ports";
import { assetHoldingDisplayName, assetHoldingKeys } from "@/ui/asset-holding-display";
import { HoldingCandlestickChart } from "@/ui/holding-candlestick-chart";
import type { ReceivedQuote } from "@/domain/longbridge-realtime";
import type { LongbridgeRealtimeState } from "@/ui/use-longbridge-realtime";
import { formatAssetAmount, formatAssetUnitPrice } from "@/ui/asset-price-display";
import type { ProfitColorScheme } from "@/ui/profit-color-scheme";
import { VibeDisclosure } from "./vibe/vibe-disclosure";
import { LongbridgeAccount, type SourceAccountHistory } from "./asset-source-card/longbridge-account";
import { AssetSourceHeader } from "@/ui/asset-source-card/source-header";
import { AssetSourceTotal } from "@/ui/asset-source-card/source-total";
import { AssetSourceTrend } from "@/ui/asset-source-card/source-trend";
import type { SourceTrendFunding } from "@/domain/source-trend-funding";
import type { SourceTrendEntry } from "@/domain/daily-trend-observations";
import { ManualAssetHistory } from "@/ui/asset-source-card/manual-asset-history";
import { AssetSourceHoldings } from "@/ui/asset-source-card/source-holdings";
import type { AssetSourceView } from "@/ui/asset-source-card/types";

export function AssetSourceCard({
  directory,
  trendRange,
  totalAnimationKey,
  source,
  history,
  funding,
  reportingExchangeRates,
  reportingCurrency,
  onEditRecord,
  onDeleteRecord,
  assetScopeHref,
  profitColorScheme,
  showSensitiveInfo,
  realtimeQuotes,
  realtimeState,
}: {
  directory?: SourceAccountHistory | null;
  realtimeQuotes?: ReadonlyMap<string, ReceivedQuote>;
  realtimeState?: LongbridgeRealtimeState;
  trendRange: AssetTrendRange | null;
  totalAnimationKey?: string;
  source: AssetSourceView;
  history: SourceTrendEntry[];
  funding: SourceTrendFunding[];
  reportingExchangeRates: AssetExchangeRate[];
  reportingCurrency: ReportingCurrency;
  onEditRecord: (record: ManualAssetRecord) => void;
  onDeleteRecord: (record: ManualAssetRecord) => void;
  assetScopeHref?: string;
  profitColorScheme: ProfitColorScheme;
  showSensitiveInfo: boolean;
}) {
  const [chartKey, setChartKey] = useState<string | null>(null);
  const { holdings } = source.snapshot;
  const holdingKeys = useMemo(() => assetHoldingKeys(source.id, holdings), [source.id, holdings]);
  const chartHolding = chartKey && holdings.find(holding => holdingKeys.get(holding) === chartKey);
  useEffect(() => {
    if (chartKey && (!showSensitiveInfo || !chartHolding)) setChartKey(null);
  }, [chartKey, chartHolding, showSensitiveInfo]);
  const isManual = assetSourceKindMetadata(source.kind)?.isManual ?? source.kind === "manual";
  const displayExchangeRates = sourceReportingConversionRates(
    source,
    reportingExchangeRates,
  );
  const formatDisplayMoney = (value: string, currency: string) => {
    const converted = convertCurrencyAmount(
      value,
      currency,
      reportingCurrency,
      displayExchangeRates,
    );
    return converted === null ? null : formatAssetAmount(converted);
  };
  const formatDisplayPrice = (
    value: string,
    currency: string,
    assetClass: AssetHolding["assetClass"],
  ) => {
    const converted = convertCurrencyAmount(
      value,
      currency,
      reportingCurrency,
      displayExchangeRates,
    );
    return converted === null
      ? null
      : formatAssetUnitPrice(converted, assetClass);
  };
  const effectiveSourceTotal = availableSourceTotal(source);
  const sourceTotal = !hasPortfolioSnapshot(source) ? "仅历史记录" : effectiveSourceTotal
    ? formatDisplayMoney(effectiveSourceTotal.amount, effectiveSourceTotal.currency)
    : "未估值";
  const details = (
    <>
      {trendRange ? (
        <AssetSourceTrend
          source={source}
          history={history}
          funding={funding}
          reportingCurrency={reportingCurrency}
          range={trendRange}
          showSensitiveInfo={showSensitiveInfo}
          formatAmount={formatAssetAmount}
        />
      ) : null}
      {isManual ? (
        <ManualAssetHistory
          source={source}
          showSensitiveInfo={showSensitiveInfo}
          formatAmount={formatAssetAmount}
          onEditRecord={onEditRecord}
          onDeleteRecord={onDeleteRecord}
        />
      ) : hasPortfolioSnapshot(source) && (
        <AssetSourceHoldings
          key={source.id}
          source={source}
          holdingKeys={holdingKeys}
          onShowCandlesticks={setChartKey}
          assetScopeHref={assetScopeHref}
          profitColorScheme={profitColorScheme}
          showSensitiveInfo={showSensitiveInfo}
          formatAmount={formatAssetAmount}
          formatDisplayMoney={formatDisplayMoney}
          formatDisplayPrice={formatDisplayPrice}
        />
      )}
    </>
  );
  return (
    <>
      <div
        className="asset-source-card vibe-data-module"
        data-vibe-module="asset-source"
        data-testid={
          source.kind === "longbridge"
            ? "longbridge-card"
            : source.kind === "binance"
              ? "binance-card"
              : source.kind === "okx"
                ? "okx-card"
                : source.kind === "bitget"
                  ? "bitget-card"
                  : source.kind === "bit"
                    ? "bit-card"
                  : source.kind === "evm-watch-ethereum"
                    ? "ethereum-watch-card"
                    : source.kind === "evm-watch-bsc"
                      ? "bsc-watch-card"
                      : source.kind === "manual"
                        ? "manual-asset-card"
              : `asset-source-card-${source.id}`
        }
      >
        {directory && trendRange ? (
          <LongbridgeAccount source={source} directory={directory} currentDay={trendRange.currentDay}
            currency={reportingCurrency} rates={reportingExchangeRates} visible={showSensitiveInfo}
            scheme={profitColorScheme} holdingKeys={holdingKeys} openChart={setChartKey} />
        ) : <>
          <AssetSourceHeader source={source} />
          <AssetSourceTotal
            source={source}
            sourceTotal={sourceTotal}
            reportingCurrency={reportingCurrency}
            totalAnimationKey={totalAnimationKey}
            showSensitiveInfo={showSensitiveInfo}
          />
        </>}
        {directory ? <VibeDisclosure className="broker-analysis" summary="余额走势与持仓盈亏">
          {details}
        </VibeDisclosure> : details}
      </div>
      {chartHolding && showSensitiveInfo ? (
        <HoldingCandlestickChart
          holding={chartHolding}
          name={assetHoldingDisplayName(chartHolding)}
          onClose={() => setChartKey(null)}
          profitColorScheme={profitColorScheme}
          realtimeQuote={realtimeQuotes?.get(chartHolding.symbol)?.quote}
          realtimeState={realtimeState}
          sourceId={source.id}
        />
      ) : null}
    </>
  );
}
