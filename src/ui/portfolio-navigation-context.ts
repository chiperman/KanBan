"use client";

import { createContext, useContext } from "react";
import { PRIMARY_DESTINATIONS } from "./workbench-navigation";

export const PortfolioNavigation = createContext(false);

export function usePortfolioNavigation() {
  return useContext(PortfolioNavigation) ? navigate : null;
}

// 只接管当前工作台已有数据的目标。演示、历史资产及服务端核对链接必须经过原页面入口。
function navigate(href: string) {
  const target = new URL(href, window.location.href);
  const { pathname, searchParams } = target;
  if (target.origin !== window.location.origin || target.hash ||
      !PRIMARY_DESTINATIONS.some(item => item.href === pathname)) return false;
  if (pathname === "/" && target.search) return false;
  if (pathname === "/assets" && searchParams.has("day")) return false;
  if (pathname === "/performance" && ["voidCheck", "recordDay", "recordId", "recordSource"].some(key => searchParams.has(key))) {
    return false;
  }
  if (window.location.href !== target.href) window.history.pushState(null, "", target);
  window.scrollTo({ top: 0, behavior: "instant" });
  return true;
}
