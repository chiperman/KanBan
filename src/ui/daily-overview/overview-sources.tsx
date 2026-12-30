import { AssetFinancialValue } from "@/ui/asset-financial-value";
import { useState } from "react";
import { SourceSymbol } from "@/ui/source-symbol";
import { availableSourceTotal } from "@/domain/evm-token-preferences";
import { isLocalTzzbSource } from "@/ui/tzzb-sources";
import { VibeLiveCounter } from "@/ui/vibe/vibe-live-counter";

import { assetSourceDisplayName } from "@/domain/asset-source-display-name";
import { type ReportingCurrency } from "@/domain/valuation";
import { type ProfitColorScheme } from "@/ui/profit-color-scheme";
import { VibeToggle, VibeLink } from "@/ui/vibe/vibe-button";
import { VibeStatusTag } from "@/ui/vibe/vibe-data-instrument";

import { amount, MetricValue } from "./presentation";
import type { buildOverviewSources } from "./sources-model";

export function OverviewSources({
  currency,
  demoMode,
  sourceSummaries,
  sourceComparisonLabel,
  showSensitiveInfo,
  profitColorScheme,
  hasPrior,
}: {
  currency: ReportingCurrency;
  demoMode: boolean;
  sourceSummaries: ReturnType<typeof buildOverviewSources>["sourceSummaries"];
  sourceComparisonLabel: string;
  showSensitiveInfo: boolean;
  profitColorScheme: ProfitColorScheme;
  hasPrior: boolean;
}) {
  const [history, setHistory] = useState(false);
  return (
    <section
      className="daily-overview__sources"
      data-testid="overview-source-summary"
      aria-label="资产来源"
    >
      <header className="daily-overview__section-heading">
        <div className="portfolio-source-actions">
          {sourceSummaries.length > 0 && <VibeToggle variant="text" size="compact"
            pressed={history} onPressedChange={setHistory}>历史对比</VibeToggle>}
          {!demoMode && <VibeLink href="/assets" variant="text" size="compact">查看资产</VibeLink>}
        </div>
      </header>
      {sourceSummaries.length === 0 ? (
        <div className="empty-state">
          <p className="empty-title">尚未接入资产来源</p>
          <VibeLink href="/asset-sources/new" variant="primary">
            新增资产来源
          </VibeLink>
        </div>
      ) : (
        <>
          <div className="daily-overview__source-head" aria-hidden="true">
            <span>账户</span>
            {history ? <>
              <span>当前金额</span><span>较{sourceComparisonLabel}变化</span><span>{sourceComparisonLabel}金额</span>
            </> : <>
              <span>原币余额</span><span>折合 {currency}</span><span>更新方式</span>
            </>}
          </div>
          <ul className="daily-overview__source-list">
            {sourceSummaries.map(({ amount: sourceAmount, comparison, health, source }) => {
              const original = availableSourceTotal(source);
              return <li key={source.id}>
                <article>
                  <div className="daily-overview__source-heading">
                    <h3>
                      <SourceSymbol source={source} />
                      {demoMode ? (
                        assetSourceDisplayName(source)
                      ) : (
                        <VibeLink variant="text" size="compact" href={`/assets?source=${encodeURIComponent(source.id)}`}>
                          {assetSourceDisplayName(source)}
                        </VibeLink>
                      )}
                    </h3>
                    {!history && <span className="portfolio-original">
                      <AssetFinancialValue unit={original?.currency}>
                        {!showSensitiveInfo ? "••••••" : original ? amount(original.amount) : "未估值"}
                      </AssetFinancialValue>
                    </span>}
                    <strong className="daily-overview__source-total">
                      {!history && <span className="daily-overview__source-column-label">折合</span>}
                      {!showSensitiveInfo ? (
                        <AssetFinancialValue unit={currency}>••••••</AssetFinancialValue>
                      ) : sourceAmount === null ? (
                        original ? "无法折算" : "—"
                      ) : (
                        <AssetFinancialValue unit={currency}>
                          <VibeLiveCounter value={amount(sourceAmount)} resetKey={currency} />
                        </AssetFinancialValue>
                      )}
                    </strong>
                  </div>
                  {!history ? <span className="portfolio-method">
                    {source.lifecycle === "disconnected" ? "已断开" : source.kind === "manual" ? "手动记录"
                      : isLocalTzzbSource(source) && source.quoteValuation?.applied ? "长桥行情另示" : "自动同步"}
                  </span> : <div className="daily-overview__source-comparison">
                    <div
                      className="daily-overview__source-change"
                      data-comparison-state={comparison.state}
                    >
                      {comparison.state === "changed" ? (
                        <>
                          <span className="daily-overview__source-column-label">
                            较{sourceComparisonLabel}变化
                          </span>
                          <MetricValue
                            currency={currency}
                            hidden={!showSensitiveInfo}
                            profitColorScheme={profitColorScheme}
                            signed
                            value={comparison.change}
                          />
                        </>
                      ) : (
                        <span>{comparison.state === "scope-change" ? "新增纳入" : "暂不可比"}</span>
                      )}
                    </div>
                    <span className="daily-overview__source-previous">
                      {!hasPrior ? (
                        "暂无可比记录"
                      ) : (
                        <>
                          <span className="daily-overview__source-column-label">
                            {sourceComparisonLabel}金额
                          </span>{" "}
                          {comparison.state === "scope-change" ? (
                            "未纳入"
                          ) : comparison.previousAmount !== undefined ? (
                            <AssetFinancialValue unit={currency}>
                              {showSensitiveInfo ? amount(comparison.previousAmount) : "••••••"}
                            </AssetFinancialValue>
                          ) : (
                            "—"
                          )}
                        </>
                      )}
                    </span>
                  </div>}
                  {health.tone !== "success" ? (
                    <VibeStatusTag tone={health.tone}>{health.label}</VibeStatusTag>
                  ) : null}
                </article>
              </li>;
            })}
          </ul>
        </>
      )}
    </section>
  );
}
