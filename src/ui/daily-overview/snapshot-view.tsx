import { Popover, PopoverContent, PopoverTitle, PopoverTrigger } from "@ui-sdk/react/popover";
import { decimalCompare, decimalSubtract, decimalToFixed } from "@/domain/decimal";
import type { ReportingCurrency } from "@/domain/valuation";
import { AssetFinancialValue } from "../asset-financial-value";
import { VibeButtonSurface } from "../vibe/vibe-button";
import { VibeIcon } from "../vibe/vibe-icon";
import { formatShanghaiShortDateTime } from "../shanghai-date-time";
import { amount, changePercent } from "./presentation";
import { signedAmount } from "../signed-amount";
import type { ChangeExplanation, Snapshot } from "@/domain/portfolio-snapshots";

type SnapshotProps = {
  start?: Snapshot;
  end?: Snapshot;
  currency: ReportingCurrency;
  result: ChangeExplanation;
};

export function ChangeInsight({ label, ...props }: SnapshotProps & { label: string }) {
  return <Popover openOnHover delay={100} closeDelay={160}>
    <PopoverTrigger render={<VibeButtonSurface variant="text" size="compact" className="insight-trigger">
      {label}<VibeIcon name="chevron" still />
    </VibeButtonSurface>} />
    <PopoverContent className="insight-panel" side="bottom" align="end" sideOffset={6} collisionPadding={16}>
      <PopoverTitle className="portfolio-page-title">区间变动详情</PopoverTitle>
      <SnapshotBreakdown {...props} />
    </PopoverContent>
  </Popover>;
}

export function SnapshotBreakdown({ start, end, result, currency }: SnapshotProps) {
  const signed = (v: string) => signedAmount(v, amount);
  const effects = result?.details.length ? Object.entries(result.effects) : [];
  if (result && (result.unmatched.length || decimalCompare(result.unknown, "0") !== 0)) {
    effects.push(["未归因", result.unknown]);
  }
  return <div className="change-insight">
    <small>{start && start.day + " – "}{end?.day} {currency}</small>
    {!result && <p>{start && end ? "来源范围有变化，暂不可比" : "缺少完整的期初或期末记录"}</p>}
    {effects.map(([name, value]) => {
      const matches = name === "未归因"
        ? result!.unmatched.map(row => [row.label, row.delta])
        : result!.details.map(row => [row.name,
          name === "汇率影响" ? row.fx
            : name === "账本净流入" ? row.funding
              : name === "范围变更" ? row.scope
                : row.profit]);
      if (name === "未归因" && decimalCompare(result!.remainder, "0") !== 0) matches.push(["汇总差额", result!.remainder]);
      return <details key={name}>
        <summary>{name}<AssetFinancialValue>{signed(value)}</AssetFinancialValue></summary>
        {name === "未归因" && <small>本金、范围、估值或汇率无法核对，未计入投资收益。</small>}
        {matches.map(([label, v], i) => <div className="insight-row" key={label + i}>
          <span>{label}</span><AssetFinancialValue>{signed(v)}</AssetFinancialValue>
        </div>)}
      </details>;
    })}
    <h3>参考汇率</h3>
    {!end?.rates.length ? <small>暂无当日汇率</small> : end.rates.map(rate => {
      const prior = start?.rates.find(x => x.baseCurrency === rate.baseCurrency && x.quoteCurrency === rate.quoteCurrency);
      return <div className="insight-row" key={rate.baseCurrency + rate.quoteCurrency}
        title={formatShanghaiShortDateTime(rate.observedAt)}>
        <span>{rate.baseCurrency} / {rate.quoteCurrency}</span>
        <span>{prior && decimalToFixed(prior.rate, 4) + " → "}{decimalToFixed(rate.rate, 4)}</span>
        {prior && <span>{changePercent(decimalSubtract(rate.rate, prior.rate), prior.rate)}</span>}
      </div>;
    })}
  </div>;
}
