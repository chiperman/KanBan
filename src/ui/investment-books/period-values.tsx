import { decimalCompare, decimalDivide, decimalMultiply, decimalToFixed } from "@/domain/decimal";
import type { ReportingCurrency } from "@/domain/valuation";
import { AssetFinancialValue } from "../asset-financial-value";
import { profitDirection, type ProfitColorScheme } from "../profit-color-scheme";
import { VibeLiveCounter } from "../vibe/vibe-live-counter";
import { VibeTooltip } from "../vibe/vibe-tooltip";
import { bookMoney } from "./shared";

const signs = { USD: "$", CNY: "¥", HKD: "HK$" };

// 账本中出金为负，已有“出金”标题的汇总栏按发生额展示。
export function withdrawalMagnitude(amount: string | null) {
  return amount?.replace(/^-/,"") ?? null;
}

export function periodAmount(value: string, currency?: ReportingCurrency, signed?: boolean) {
  const direction = decimalCompare(value, "0");
  const sign = direction < 0 ? "−" : signed && direction > 0 ? "+" : "";
  const absolute = value.replace(/^[+-]/,"");
  return currency ? sign + signs[currency] + bookMoney(absolute) :
    sign + decimalToFixed(decimalMultiply(absolute, "100"), 2) + "%";
}

// 日历窄格与月度汇总同币时共用单位。原币回退保留币种，完整精度留在悬停、读屏和明细中。
function CalendarValue({ value, currency, unit, text }: {
  value: string;
  currency: ReportingCurrency;
  unit: ReportingCurrency;
  text: string;
}) {
  const number = value.replace(/^[+-]/, "");
  const sign = text.startsWith("−") || text.startsWith("+") ? text[0] : "";
  const prefix = sign + (currency === unit ? "" : signs[currency]);
  const plain = bookMoney(number).replaceAll(",", "");
  const scale = decimalCompare(number, "100000000") >= 0 ? "100000000" : "10000";
  const short = (prefix + plain).length <= 10 || decimalCompare(number, scale) < 0
    ? prefix + plain
    : prefix + decimalToFixed(decimalDivide(number, scale), 2) + (scale === "10000" ? "万" : "亿");
  return <span className="calendar-value" data-long={text.length > 14 ? "extra" : text.length > 11 || undefined}>
    <AssetFinancialValue className="calendar-full">{text}</AssetFinancialValue>
    <VibeTooltip label={text}>
      <span className="calendar-short"><AssetFinancialValue>{short}</AssetFinancialValue></span>
    </VibeTooltip>
  </span>;
}

export function PeriodValue({ value, currency, scheme, visible, live, signed = !!scheme, empty = "—", calendarUnit }: {
  value: string | null;
  currency?: ReportingCurrency;
  scheme?: ProfitColorScheme;
  visible: boolean;
  live?: boolean;
  calendarUnit?: ReportingCurrency;
  signed?: boolean;
  empty?: string;
}) {
  if (visible && value === null) return <span className="earnings-unavailable">{empty}</span>;
  const text = !visible || value == null ? "••••••" : periodAmount(value, currency, signed);
  return <span className="profit-color-value" data-profit-color-scheme={scheme}
    data-profit-direction={visible && scheme && value != null ? profitDirection(value) : undefined}>
    {visible && calendarUnit && currency && value != null ?
      <CalendarValue value={value} currency={currency} unit={calendarUnit} text={text} /> :
      <AssetFinancialValue>{visible && live ? <VibeLiveCounter value={text} animate transition={{key:text, durationMs:600}} /> : text}</AssetFinancialValue>}
  </span>;
}
