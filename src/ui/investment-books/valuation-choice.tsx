import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Input } from "@ui-sdk/react/input";
import type { BookRecord, BookValuation } from "@/domain/investment-books";
import { parseSourceInvestmentRecordAmount } from "@/domain/source-investment-records";
import { formatAssetAmount, formatRecordedAmount } from "@/ui/asset-price-display";
import { formatShanghaiDateTime } from "@/ui/shanghai-date-time";
import { VibeRadioControl } from "@/ui/vibe/vibe-choice-control";
import { VibeRadioGroup } from "@/ui/vibe/vibe-radio";
import { VibeTooltip } from "@/ui/vibe/vibe-tooltip";

type Choice = NonNullable<BookRecord["valuationSource"]>;

function SourceLabel({ source, label, at }: { source: Choice; label: string; at?: string }) {
  const time = at && formatShanghaiDateTime(at);
  return (
    <span className="book-valuation__source">
      <VibeRadioControl value={source} aria-label={label} />
      <span>
        {label}
        {time ? <VibeTooltip label={time}><time dateTime={at}>{time.slice(11)}</time></VibeTooltip> : null}
      </span>
    </span>
  );
}

export function ValuationChoice({ automatic, manual, currency, amount, source, onChange }: {
  automatic: NonNullable<BookValuation["automatic"]>;
  manual?: BookRecord;
  currency: string;
  amount: string;
  source: Choice;
  onChange(source: Choice, amount: string): void;
}) {
  const input = useRef<HTMLInputElement>(null);
  const [editing, setEditing] = useState(false);
  useLayoutEffect(() => {
    if (editing && input.current === document.activeElement) input.current?.select();
  }, [editing]);
  let error = "";
  try {
    parseSourceInvestmentRecordAmount(amount, "valuation");
  } catch {
    if (amount) error = "请输入非负金额，最多八位小数、18 位整数";
    else if (manual && source === "automatic") error = "切回自动同步时，请保留手动金额。";
  }
  useEffect(() => input.current?.setCustomValidity(error), [error]);
  const formatted = !amount || error || editing ? amount : formatRecordedAmount(amount);
  return (
    <div className="book-valuation">
      <span className="vibe-field__label">采用金额</span>
      <VibeRadioGroup<Choice> label="采用金额" value={source} className="book-valuation"
        onValueChange={next => onChange(next, amount)}>
        <label className="vibe-choice book-valuation__line">
          <SourceLabel source="automatic" label="自动同步" at={automatic.at} />
          <span className="book-valuation__money">
            {formatAssetAmount(automatic.amount)}<span>{currency}</span>
          </span>
        </label>
        <div className="vibe-choice book-valuation__line">
          <label><SourceLabel source="manual" label={manual?.origin === "import" ? "导入历史" : "手动记录"} at={manual?.recordedAt} /></label>
          <label className="book-valuation__money book-valuation__input">
            <Input ref={input}
              aria-label={`手动金额（${currency}）`} aria-invalid={!!error}
              inputMode="decimal" autoComplete="off" placeholder="输入金额"
              value={formatted}
              onValueChange={value => onChange("manual", value)}
              onFocus={() => setEditing(true)}
              onBlur={() => setEditing(false)}
            />
            <span>{currency}</span>
          </label>
        </div>
      </VibeRadioGroup>
      {error && !editing ? <p role="alert">{error}</p> : null}
    </div>
  );
}
