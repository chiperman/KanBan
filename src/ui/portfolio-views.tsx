"use client";

import dynamic from "next/dynamic";
import { memo } from "react";

// 集中声明 SSR 入口，让 Next 在首个文档中就能发现当前视图及其图表脚本。
export const DailyOverviewWorkspace = dynamic(() => import("./daily-overview-workspace").then(module => module.DailyOverviewWorkspace));

// 预取和渲染共用同一个模块请求。只保留代码，不在模块作用域保存工作台数据。
let assetModule: Promise<typeof import("./assets-holdings-workspace")> | undefined;
let trendsModule: Promise<typeof import("./portfolio-trends")> | undefined;

// 首屏加载后先发起另一个工作区的脚本请求。即使有图片等资源迟迟未完成，
// 挂载半秒后也会继续。调用者只等请求入队，不等脚本返回。
export async function preloadWorkspaces(fromAssets: boolean, signal: AbortSignal) {
  if (document.readyState !== "complete") {
    await new Promise<void>(resolve => {
      function done() {
        window.clearTimeout(timer);
        window.removeEventListener("load", done);
        signal.removeEventListener("abort", done);
        resolve();
      }
      const timer = window.setTimeout(done, 500);
      window.addEventListener("load", done);
      signal.addEventListener("abort", done);
    });
  }
  if (signal.aborted) return;
  if (fromAssets) {
    trendsModule ??= import("./portfolio-trends");
    void trendsModule.catch(() => { trendsModule = undefined; });
  } else {
    assetModule ??= import("./assets-holdings-workspace");
    void assetModule.catch(() => { assetModule = undefined; });
  }
}

export const Assets = memo(dynamic(() =>
  (assetModule ?? import("./assets-holdings-workspace")).then(module => module.AssetsHoldingsWorkspace)));
export const Trends = memo(dynamic(() =>
  (trendsModule ?? import("./portfolio-trends")).then(module => module.PortfolioTrends)));
