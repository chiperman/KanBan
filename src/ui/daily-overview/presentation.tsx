import { decimalCompare, decimalDivide, decimalMultiply, decimalToFixed } from "@/domain/decimal";
import { currencySymbols, formatAssetAmount } from "@/ui/asset-price-display";

import { type ReportingCurrency } from "@/domain/valuation";
import { profitDirection, type ProfitColorScheme } from "@/ui/profit-color-scheme";
import { signedAmount } from "@/ui/signed-amount";
import { VibeMetric } from "@/ui/vibe/vibe-data-instrument";
import type { LiveCounterTransition } from "@/ui/vibe/vibe-live-counter";

export function amount(value: string): string {
  return formatAssetAmount(value);
}

export function MetricValue({
  currency,
  transition,
  useSymbol = false,
  hidden,
  profitColorScheme,
  signed = false,
  unavailableLabel = "数据不足",
  value,
}: {
  currency: ReportingCurrency;
  transition?: LiveCounterTransition;
  useSymbol?: boolean;
  hidden: boolean;
  profitColorScheme?: ProfitColorScheme;
  signed?: boolean;
  unavailableLabel?: string;
  value: string | null;
}) {
  if (value === null) {
    return <span className="daily-overview__unavailable">{unavailableLabel}</span>;
  }
  return (
    <VibeMetric
      className={hidden ? "daily-overview__private" : profitColorScheme ? "profit-color-value" : undefined}
      data-profit-color-scheme={hidden ? undefined : profitColorScheme}
      data-profit-direction={!hidden && profitColorScheme ? profitDirection(value) : undefined}
      masked={hidden}
      currencySymbol={useSymbol ? currencySymbols[currency] : undefined}
      unit={currency}
      transition={transition}
      value={signed ? signedAmount(value, amount, { signZero: true }) : amount(value)}
    />
  );
}

export function changePercent(change: string, base: string) {
  if (decimalCompare(base, "0") <= 0) return null;
  const percent = decimalMultiply(decimalDivide(change, base), "100");
  return signedAmount(percent, value => decimalToFixed(value, 2)) + "%";
}

export function ChangePercent({ change, base, profitColorScheme }: { change: string; base: string; profitColorScheme?: ProfitColorScheme }) {
  const percent = changePercent(change, base);
  return percent && <span className="asset-financial-number change-percent profit-color-value"
    data-profit-color-scheme={profitColorScheme} data-profit-direction={profitDirection(change)}>{percent}</span>;
}
