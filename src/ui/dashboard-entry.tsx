"use client";

import dynamic from "next/dynamic";
import type { ComponentProps } from "react";
import { preloadPerformance } from "./use-portfolio-data";

export { DailyOverviewWorkspace } from "./portfolio-views";

// 仅已鉴权的总览预载收益数据。浏览器可以同时下载工作台脚本和收益分析。
const Overview = dynamic(() => import("./overview-entry").then(module => module.OverviewEntry));

export function PortfolioWorkspace(props: ComponentProps<typeof Overview>) {
  preloadPerformance();
  return <Overview {...props} />;
}
