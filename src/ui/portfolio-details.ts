import { createContext, type ReactNode } from "react";
import type { SnapshotHistory } from "@/domain/portfolio-snapshots";
import type { ReadBookBalances } from "@/domain/investment-book-balances";

// 只在查看较早区间或账本余额时订阅。补齐明细不改变当前月的图表和账本。
export const PortfolioDetails = createContext<{
  history?: SnapshotHistory;
  balances?: ReadBookBalances;
  historyStatus?: ReactNode;
  balanceStatus?: ReactNode;
}>({});
