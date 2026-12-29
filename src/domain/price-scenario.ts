import { decimalAdd, decimalCompare, decimalDivide, decimalMultiply, decimalToFixed } from "./decimal";

export function priceScenario(total: string, position: string, changePercent: number) {
  const impact = decimalMultiply(position, decimalDivide(changePercent.toFixed(4), "100"));
  return {
    total, position, changePercent,
    impact: decimalToFixed(impact, 2),
    impactPercent: decimalCompare(total, "0") === 0
      ? null
      : decimalToFixed(decimalMultiply(decimalDivide(impact, total), "100"), 2) + "%",
    after: decimalToFixed(decimalAdd(total, impact), 2),
    positionAfter: decimalToFixed(decimalAdd(position, impact), 2),
  };
}
