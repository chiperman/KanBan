// 仅供演示的固定快照。金额为整美元，五档跌幅下的单价均为整数。
export const snapshot = {
  time: "2026/12/28 16:00 UTC+8",
  shares: 250,
  price: 160,
  stock: "NVDA",
  otherStocks: 35_000,
  cash: 25_000,
};
export const scopes = [
  { value: "all", label: "全部账户", other: snapshot.otherStocks + snapshot.cash },
  { value: "one", label: "账户一", other: 20_000 },
] as const;
export const drops = [0, 10, 20, 30, 40];
export type Scenario = {
  scope: typeof scopes[number]["value"];
  drop: number;
};
export const original: Scenario = { scope: "all", drop: 20 };

export function money(value: number) {
  return "$" + value.toLocaleString("en-US");
}

export function simulate({ scope, drop }: Scenario) {
  const { shares, price, stock } = snapshot;
  const { label, other } = scopes[scope === "all" ? 0 : 1];
  const holding = shares * price;
  const base = holding + other;
  const nextPrice = price * (100 - drop) / 100;
  const remaining = shares * nextPrice;
  const loss = holding - remaining;
  const total = remaining + other;
  const rate = loss ? "−" + Number((100 * loss / base).toFixed(2)) + "%" : "0%";
  const condition = `${label} · USD · ${stock} 跌 ${drop}%`;
  return {
    scope, drop, label, other, holding, base, nextPrice, remaining, loss, total, rate, condition,
    question: `如果看${label}，${stock} 跌 ${drop}%，我的总资产会变成多少？`,
    formula: `${shares} 股 × ${money(nextPrice)} ＋ ${money(other)} ＝ ${money(total)}`,
  };
}

export type Trial = ReturnType<typeof simulate>;
