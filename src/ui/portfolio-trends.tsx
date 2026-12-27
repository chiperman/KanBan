import type { ComponentProps } from "react";
import { DailyOverviewWorkspace } from "./daily-overview-workspace";
import { InvestmentBooksWorkspace } from "./investment-books-workspace";

export type TrendWorkspaceProps =
  | ({ view: "overview" } & ComponentProps<typeof DailyOverviewWorkspace>)
  | ({ view: "performance" } & ComponentProps<typeof InvestmentBooksWorkspace>);

// 总览和收益共用趋势及账本模块。两者一起加载，资产入口仍只加载持仓。
export function PortfolioTrends(props: TrendWorkspaceProps) {
  return props.view === "overview" ? <DailyOverviewWorkspace {...props} /> : <InvestmentBooksWorkspace {...props} />;
}
