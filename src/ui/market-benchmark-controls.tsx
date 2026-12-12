"use client";

import { ToggleGroup } from "@ui-sdk/react/toggle";
import type { ReactNode } from "react";

import {
  MARKET_BENCHMARKS,
  marketBenchmarkLabel,
  type MarketBenchmarkSymbol,
} from "@/domain/market-benchmark";
import { retryMarketBenchmarkCandles, type MarketBenchmarkDataState } from "@/ui/market-benchmark";
import { VibeButton, VibeToggle } from "@/ui/vibe/vibe-button";

function assetLabel(assetScopeLabel: string): string {
  return assetScopeLabel.endsWith("资产")
    ? assetScopeLabel
    : `${assetScopeLabel}资产`;
}

function BenchmarkState({
  children,
  title,
  tone,
}: {
  children?: ReactNode;
  title: string;
  tone: "error" | "warning" | "muted";
}) {
  return (
    <div className="investment-performance__benchmark-state" data-vibe-tone={tone} role="status">
      <strong>{title}</strong>
      {children ? <span>{children}</span> : null}
    </div>
  );
}

export function MarketBenchmarkControls({
  assetScopeLabel,
  dataState,
  enabledSymbols,
  formatDay,
  onEnabledSymbolsChange,
  returnComparison = false,
  returnLabel = "累计收益率",
}: {
  assetScopeLabel: string;
  dataState: MarketBenchmarkDataState;
  enabledSymbols: MarketBenchmarkSymbol[];
  formatDay(day: string): string;
  onEnabledSymbolsChange(symbols: MarketBenchmarkSymbol[]): void;
  returnComparison?: boolean;
  returnLabel?: string;
}) {
  const assetsLabel = assetLabel(assetScopeLabel);

  const comparisonReady = enabledSymbols.length > 0 &&
    dataState.kind === "ready" && dataState.comparison.reason === null;
  const stateTitle = returnComparison
    ? comparisonReady ? "区间收益率" : returnLabel
    : comparisonReady ? "资产变化率" : "资产金额";
  const retryable = enabledSymbols.length > 0 && (dataState.kind === "failed" || dataState.kind === "missing");
  let tone: "error" | "warning" | "muted" = "muted";
  let stateDescription: string | undefined;
  if (dataState.kind === "idle") {
    stateDescription = returnComparison
      ? undefined
      : "未选指数，选择至少一个指数即可查看市场对比。";
  } else if (comparisonReady) {
    stateDescription = returnComparison
      ? undefined
      : `${assetsLabel}与指数从共同起点比较；资产变化包含资金进出。`;
  } else if (dataState.kind === "loading") {
    stateDescription = "正在加载指数…";
  } else if (dataState.kind === "unavailable") {
    stateDescription = "接入长桥行情后可对比。";
  } else if (dataState.kind === "failed") {
    tone = "error";
    stateDescription = "指数加载失败。";
  } else if (dataState.kind === "missing") {
    tone = "warning";
    const names = dataState.symbols.map(marketBenchmarkLabel).join("、");
    stateDescription = dataState.symbols.length < enabledSymbols.length
      ? `${names} 暂无行情，取消勾选后可对比其他指数。`
      : `${names} 暂无行情。`;
  } else {
    tone = "warning";
    stateDescription = dataState.comparison.reason!;
  }

  return (
    <div className="investment-performance__benchmark" data-testid="performance-benchmark">
      <div className="investment-performance__benchmark-heading">
        <div>
          <strong>市场对比</strong>
        </div>
        <span
          aria-atomic="true"
          className="investment-performance__benchmark-baseline"
          role="status"
        >
          {comparisonReady && dataState.kind === "ready" && dataState.comparison.baselineDay !== null
            ? `基准起点 ${formatDay(dataState.comparison.baselineDay)}`
            : "\u00a0"}
        </span>
      </div>
      <ToggleGroup<MarketBenchmarkSymbol>
        aria-label="市场指数"
        className="investment-performance__benchmark-controls"
        multiple
        value={enabledSymbols}
        onValueChange={onEnabledSymbolsChange}
      >
        {MARKET_BENCHMARKS.map((benchmark) => (
            <VibeToggle
              value={benchmark.symbol}
              className="investment-performance__benchmark-toggle"
              key={benchmark.symbol}
              variant="outline"
            >
              <span
                aria-hidden="true"
                className={`benchmark-color-swatch benchmark-color-swatch--${benchmark.symbol === ".SPX.US" ? "spx" : "ndx"}`}
              />
              {benchmark.label}
            </VibeToggle>
        ))}
      </ToggleGroup>
      {!returnComparison || stateDescription ? (
        <BenchmarkState title={stateTitle} tone={tone}>
          {stateDescription}
          {retryable ? (
            <VibeButton onClick={retryMarketBenchmarkCandles} type="button" variant="text">重试</VibeButton>
          ) : null}
        </BenchmarkState>
      ) : null}
    </div>
  );
}
