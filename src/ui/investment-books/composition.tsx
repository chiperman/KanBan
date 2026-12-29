import { decimalCompare } from "@/domain/decimal";
import type { PerformancePeriod } from "@/domain/investment-analysis";
import type { ProfitColorScheme } from "../profit-color-scheme";
import { VibeButton } from "../vibe/vibe-button";
import { VibeIcon } from "../vibe/vibe-icon";
import { PeriodValue, withdrawalMagnitude } from "./period-values";

export type FlowKind = "deposit" | "withdrawal" | "all";

export function BookComposition({ result, onFunds, scheme, visible, yearControl }: {
  yearControl: React.ReactNode;
  result: PerformancePeriod;
  onFunds(kind: FlowKind): void;
  scheme: ProfitColorScheme;
  visible: boolean;
}) {
  const { currency, incoming, outgoing, openingBalance, net, profit, total, period, displayStart } = result;
  const showScope = visible && result.scope !== null && decimalCompare(result.scope, "0") !== 0;
  const fromOpening = period.includeStart || result.rows[0].effective > period.start;
  const fx = result.rows[0].book.currency !== currency;
  const { openingCarriedFrom, closingCarriedFrom } = result.rows[0];
  function flow(name: string, kind: FlowKind, value: string | null) {
    return <VibeButton variant="outline" type="button" onClick={() => onFunds(kind)}>
      <small>{name} <VibeIcon name="arrow-up-right" /></small>
      <PeriodValue currency={currency} value={value} signed={kind === "all"} visible={visible} />
    </VibeButton>;
  }
  return <section className="earnings-composition" aria-label="资产构成">
    <div className="slim-row">
      <h2>资产构成{fx && <small>{visible && result.carriedRates.length ? "按最近可用汇率折算" : "按期末汇率折算"}</small>}</h2>
      {yearControl}
    </div>
    <div className="composition-map">
      <div className="composition-pair">
        {flow("入金", "deposit", incoming)}
        {flow("出金", "withdrawal", withdrawalMagnitude(outgoing))}
      </div>
      <svg aria-hidden="true" viewBox="0 0 600 40" preserveAspectRatio="none">
        <path d={showScope ? "M200 0 Q225 10 225 40 M400 0 C400 20 225 20 225 40" :
          "M200 0 C200 20 300 20 300 40 M400 0 C400 20 300 20 300 40"} />
      </svg>
      <div className="composition-terms">
        <article><small>{fromOpening ? "期初本金" : "期初资产"} · {displayStart}</small>
          {visible && openingCarriedFrom && <small>沿用 {openingCarriedFrom} 估值</small>}
          <PeriodValue currency={currency} value={openingBalance} visible={visible} /></article>
        {flow("净投入", "all", net)}
        {showScope && <article><small>范围变更</small>
          <PeriodValue currency={currency} value={result.scope} signed visible={visible} /></article>}
        <article><small>投资收益</small><PeriodValue currency={currency} value={profit} scheme={scheme} visible={visible} /></article>
      </div>
      <svg aria-hidden="true" viewBox="0 0 600 40" preserveAspectRatio="none">
        <path d={showScope ? "M75 0 C75 22 300 18 300 40 M225 0 Q225 20 300 40 M375 0 Q375 20 300 40 M525 0 C525 22 300 18 300 40" :
          "M100 0 C100 22 300 18 300 40 M300 0 V40 M500 0 C500 22 300 18 300 40"} />
      </svg>
      <article><small>期末资产 · {period.end}</small>
        {visible && closingCarriedFrom && <small>沿用 {closingCarriedFrom} 估值</small>}
        <PeriodValue value={total} currency={currency} visible={visible} /></article>
    </div>
  </section>;
}
