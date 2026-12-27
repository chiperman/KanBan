"use client";

import dynamic from "next/dynamic";
import type { ComponentProps } from "react";
import { preloadPerformance } from "./use-portfolio-data";

// 同一路径下的登录、演示和工作台分别加载，服务端仍按会话选择并渲染首屏。
export const OwnerLogin = dynamic(() => import("./owner-login").then(module => module.OwnerLogin));
export { DailyOverviewWorkspace } from "./portfolio-views";

// 仅已鉴权的总览预载收益数据。浏览器可以同时下载工作台脚本和收益分析。
const Overview = dynamic(() => import("./overview-entry").then(module => module.OverviewEntry));

export function PortfolioWorkspace(props: ComponentProps<typeof Overview>) {
  preloadPerformance();
  return <Overview {...props} />;
}
