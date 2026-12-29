import { createContext, type ReactNode } from "react";
import type { SnapshotHistory } from "@/domain/portfolio-snapshots";
import type { BalanceSnapshots } from "./investment-books/calendar-detail";

// 只在查看较早区间或日历余额时订阅。补齐明细不改变当前月的图表和账本。
export const PortfolioDetails = createContext<{
  history?: SnapshotHistory;
  balances?: BalanceSnapshots;
  historyStatus?: ReactNode;
  balanceStatus?: ReactNode;
}>({});
