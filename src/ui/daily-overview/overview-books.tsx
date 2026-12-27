import { VibeEntityLink } from "@/ui/vibe/vibe-entity-link";

import {
  type prepareBookSummary,
  resolveBookSummary,
} from "@/domain/investment-books";
import { type ReportingCurrency } from "@/domain/valuation";
import { type ProfitColorScheme } from "@/ui/profit-color-scheme";

import { MetricValue } from "./presentation";
import type { OverviewSource } from "./sources-model";

export function OverviewBooks({
  showHeading = false,
  investmentBooks,
  liveSources,
  showSensitiveInfo,
  profitColorScheme,
  currency,
}: {
  showHeading?: boolean;
  investmentBooks?: ReturnType<typeof prepareBookSummary>[];
  liveSources: OverviewSource[];
  showSensitiveInfo: boolean;
  profitColorScheme: ProfitColorScheme;
  currency: ReportingCurrency;
}) {
  if (!investmentBooks) {
    return (
      <section className="daily-overview__summary" data-compact="true" aria-label="本金与收益摘要">
        <p className="daily-overview__summary-label">本金与收益</p>
        <MetricValue currency={currency} hidden={!showSensitiveInfo} value={null} />
      </section>
    );
  }
  return (
    <section className="daily-overview__books" aria-label="投资账本">
      {showHeading && <h2>投资账本</h2>}
      <div className="daily-overview__books-grid">
        {investmentBooks.map((entry) => {
          const result = resolveBookSummary(entry, liveSources);
          const { book, summary } = result;
          const hasBookValues =
            summary != null &&
            [summary.total, summary.netInvestment, summary.profit].some((value) => value !== null);
          return (
            <article key={book.id} className="daily-overview__book">
              <h3>
                <VibeEntityLink
                  href={`/performance?book=${book.id}`}
                  aria-label={`查看${book.name}投资账本`}
                >
                  {book.name}
                </VibeEntityLink>
              </h3>
              {hasBookValues && summary ? (
                <>
                  <div className="daily-overview__book-total" aria-label={`${book.name}资产金额`}>
                    <MetricValue
                      currency={book.currency}
                      hidden={!showSensitiveInfo}
                      value={summary.total}
                    />
                  </div>
                  {summary.netInvestment !== null || summary.profit !== null ? (
                    <dl className="daily-overview__book-metrics">
                      <div>
                        <dt>累计净投入</dt>
                        <dd>
                          <MetricValue
                            currency={book.currency}
                            hidden={!showSensitiveInfo}
                            value={summary.netInvestment}
                          />
                        </dd>
                      </div>
                      <div>
                        <dt>累计收益</dt>
                        <dd>
                          <MetricValue
                            currency={book.currency}
                            hidden={!showSensitiveInfo}
                            profitColorScheme={profitColorScheme}
                            signed
                            value={summary.profit}
                          />
                        </dd>
                      </div>
                    </dl>
                  ) : null}
                  <p className="daily-overview__book-date">
                    {summary.total !== null ? `截至 ${summary.day}` : "暂无完整资产记录"}
                  </p>
                </>
              ) : result.summaryMissingReason && showSensitiveInfo ? null : (
                <p className="daily-overview__book-date">{summary ? "数据不足" : "暂无资产记录"}</p>
              )}
              {showSensitiveInfo && result.summaryMissingReason ? (
                <p className="daily-overview__book-warning">{result.summaryMissingReason}</p>
              ) : null}
            </article>
          );
        })}
      </div>
    </section>
  );
}
