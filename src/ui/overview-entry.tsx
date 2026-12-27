import { memo } from "react";
import type { PortfolioData } from "@/server/portfolio";
import { PortfolioTrends } from "./portfolio-trends";
import { PortfolioWorkspace } from "./portfolio-workspace";

// 总览与收益共用趋势、账本计算和交互控件。总览入口直接装配，避免工作台挂载时再等待一个异步模块。
const Trends = memo(PortfolioTrends);

export function OverviewEntry({ data }: { data: PortfolioData }) {
  return <PortfolioWorkspace data={data} Trends={Trends} />;
}
