"use client";

import { ToggleGroup } from "@ui-sdk/react/toggle";

import { decimalCompare, decimalMultiply, decimalSubtract, decimalToFixed } from "@/domain/decimal";
import { MARKET_BENCHMARKS, marketBenchmarkLabel, type MarketBenchmarkSymbol } from "@/domain/market-benchmark";
import { AssetFinancialValue } from "./asset-financial-value";
import { periodAmount } from "./investment-books/period-values";
import { retryMarketBenchmarkCandles, type MarketBenchmarkDataState } from "./market-benchmark";
import { VibeButton, VibeToggle } from "./vibe/vibe-button";
import { VibeTooltip } from "./vibe/vibe-tooltip";

function comparisonHint(asset: string | null | undefined, index: string | null | undefined) {
  if (asset == null || index == null) return null;
  const difference = decimalToFixed(decimalMultiply(decimalSubtract(asset, index), "100"), 2);
  const direction = decimalCompare(difference, "0");
  return direction === 0 ? "与指数持平" :
    `${direction > 0 ? "跑赢" : "落后"} ${difference.replace(/^-/, "")} 个百分点`;
}

function comparisonStatus(state: MarketBenchmarkDataState, enabled: number) {
  switch (state.kind) {
    case "idle": return null;
    case "loading": return "正在加载指数…";
    case "unavailable": return "接入长桥行情后可对比。";
    case "failed": return "指数加载失败。";
    case "missing": {
      const names = state.symbols.map(marketBenchmarkLabel).join("、");
      return state.symbols.length < enabled
        ? `${names} 暂无行情，取消勾选后可对比其他指数。`
        : `${names} 暂无行情。`;
    }
    case "ready": return state.comparison.reason;
  }
}

export function MarketBenchmarkControls({
  assetScopeLabel,
  dataState,
  enabledSymbols,
  onEnabledSymbolsChange,
  focusDay,
}: {
  assetScopeLabel: string;
  dataState: MarketBenchmarkDataState;
  enabledSymbols: MarketBenchmarkSymbol[];
  onEnabledSymbolsChange(symbols: MarketBenchmarkSymbol[]): void;
  focusDay?: string;
}) {
  const comparison = dataState.kind === "ready" ? dataState.comparison : null;
  const point = comparison?.points.find(row => row.day === focusDay);

  return (
    <div className="investment-performance__benchmark" data-testid="performance-benchmark">
      <div className="investment-performance__benchmark-heading">
        <strong>
          <span className="benchmark-color-swatch benchmark-color-swatch--assets" aria-hidden="true" />
          {assetScopeLabel}
          <span className="investment-performance__benchmark-reading">
            {point?.assets != null && <AssetFinancialValue>{periodAmount(point.assets, undefined, true)}</AssetFinancialValue>}
          </span>
        </strong>
      </div>
      <ToggleGroup<MarketBenchmarkSymbol>
        aria-label="市场指数"
        className="investment-performance__benchmark-controls"
        multiple
        value={enabledSymbols}
        onValueChange={onEnabledSymbolsChange}
      >
        {MARKET_BENCHMARKS.map(({ label, symbol }) => {
          const value = point?.[symbol];
          const action = enabledSymbols.includes(symbol) ? "隐藏" : "显示";
          const carried = comparison?.carriedFrom?.[symbol];
          const difference = comparisonHint(point?.assets, value);
          const hint = carried ? `区间内没有新的收盘价，沿用 ${carried} 收盘 · 点击隐藏`
            : difference ? `${assetScopeLabel}${difference} · 点击隐藏` : `${action}${label}`;
          return (
            <VibeTooltip key={symbol} label={hint}>
              <VibeToggle
                value={symbol}
                aria-label={label}
                className="investment-performance__benchmark-toggle"
                variant="tab" size="compact"
              >
                <span aria-hidden="true" className={`benchmark-color-swatch benchmark-color-swatch--${symbol === ".SPX.US" ? "spx" : "ndx"}`} />
                {label}
                <span className="investment-performance__benchmark-reading">
                  {carried ? <span className="investment-performance__benchmark-baseline">沿用 {carried.slice(5)}</span> :
                    value != null && <AssetFinancialValue>{periodAmount(value, undefined, true)}</AssetFinancialValue>}
                </span>
              </VibeToggle>
            </VibeTooltip>
          );
        })}
      </ToggleGroup>
    </div>
  );
}

export function MarketBenchmarkFeedback({ dataState, enabled, startDay }: {
  dataState: MarketBenchmarkDataState; enabled: number; startDay: string;
}) {
  const description = comparisonStatus(dataState, enabled);
  const baseline = dataState.kind === "ready" ? dataState.comparison.baselineDay : null;
  const differentStart = baseline && startDay !== baseline;
  if (!description && !differentStart) return null;
  const retryable = dataState.kind === "failed" || dataState.kind === "missing";
  return <div className="investment-performance__benchmark-state" role="status">
    {differentStart && <span>对比自 {baseline}</span>}
    {description && <span>{description}</span>}
    {retryable && <VibeButton onClick={retryMarketBenchmarkCandles} type="button" variant="text">重试</VibeButton>}
  </div>;
}
