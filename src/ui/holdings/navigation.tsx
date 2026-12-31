"use client";

import { useSearchParams } from "next/navigation";
import { createContext, useContext, useEffect, useLayoutEffect, useState, type ReactNode } from "react";
import { OWNER_LOCK_EVENT } from "@/shared/session-policy";
import type { CandleViewport } from "../holding-candlestick-chart";
import type { AccountTrendState } from "../asset-source-card/source-trend";
import type { HoldingScope, SourceCategory } from "./model";

export type TableBookmark = { expanded: string | null; size: string; page: number; scope: string };
type Filters = {
  mode: "assets" | "accounts";
  directoryQuery: string;
  query: string;
  accountQuery: string;
  selected: string[];
  category: SourceCategory | null;
  small: boolean;
  ascending: boolean;
  table?: TableBookmark;
};
type View = { local?: { key: string; holding?: string }; source?: string; position?: string; focus?: HoldingScope };
type Frame = {
  view?: View;
  candle?: CandleViewport;
  trend?: AccountTrendState;
  parent?: Frame;
  scroll: number;
  previousURL: string;
  filters?: Filters;
};

// 仅在当前页面会话保留浏览路径。URL 不记录筛选文字、仓位标识或金额。
const HistoryContext = createContext<Map<string, Frame> | null>(null);

export function HoldingsHistoryProvider({ children }: { children: ReactNode }) {
  const [frames] = useState(() => new Map<string, Frame>());
  useEffect(() => {
    const clear = () => frames.clear();
    window.addEventListener(OWNER_LOCK_EVENT, clear);
    return () => window.removeEventListener(OWNER_LOCK_EVENT, clear);
  }, [frames]);
  return <HistoryContext.Provider value={frames}>{children}</HistoryContext.Provider>;
}

function entryFrame(source?: string): Frame {
  return { view: source?.startsWith("tzzb:") ? { local: { key: source.slice(5) } } : source ? { source } : undefined, scroll: 0, previousURL: "" };
}

export function useHoldingsNavigation() {
  const params = useSearchParams();
  const frames = useContext(HistoryContext)!;
  const key = params.get("detail");
  const initialSource = params.get("source") || undefined;
  const target = key ? frames.get(key) : undefined;
  const [root, setRoot] = useState<Frame>(() => {
    // 从来源设置重挂工作台时，沿原路径找回列表状态。
    let ancestor = target;
    while (ancestor?.parent) ancestor = ancestor.parent;
    return ancestor?.previousURL === "" ? ancestor : entryFrame(initialSource);
  });
  // 刷新后只剩 URL 中的账户，返回列表或直达其他账户时重建入口。
  if (!target && (root.view?.local ? "tzzb:" + root.view.local.key : root.view?.source) !== initialSource) {
    setRoot(entryFrame(initialSource));
  }
  const frame = target ?? root;
  useLayoutEffect(() => {
    const top = frame.scroll;
    // 异步图表可能尚未占满原高度。恢复到目标后即停止，用户滚动优先。
    const observer = new ResizeObserver(restore);
    function restore() {
      window.scrollTo({ top, behavior: "instant" });
      if (Math.abs(window.scrollY - top) < 1) observer.disconnect();
    }
    function remember() {
      observer.disconnect();
      frame.scroll = window.scrollY;
    }
    observer.observe(document.body);
    restore();
    window.addEventListener("scroll", remember);
    return () => {
      observer.disconnect();
      window.removeEventListener("scroll", remember);
    };
  }, [frame]);

  function navigate(view: View, replace: boolean) {
    const url = new URL(window.location.href);
    const id = crypto.randomUUID();
    const previousURL = url.pathname + url.search;
    frame.scroll = window.scrollY;
    const filters = frame.filters;
    url.searchParams.set("detail", id);
    if (view.source && !view.position) url.searchParams.set("source", view.source);
    frames.set(id, {
      view, filters: view.position || !filters ? filters : { ...filters, table: undefined, accountQuery: "", ascending: false },
      parent: replace ? frame.parent : frame,
      previousURL: replace && frame !== root ? frame.previousURL : previousURL,
      scroll: 0,
    });
    if (replace) {
      if (key) frames.delete(key);
      window.history.replaceState({ holdingsFrame: id }, "", url);
    } else {
      window.history.pushState({ holdingsFrame: id }, "", url);
    }
  }
  function back() {
    if (frame === root) return;
    if (window.history.state?.holdingsFrame === key) window.history.back();
    // 从来源设置回到详情后，前一个浏览器条目是设置页，此时按原来的父级路径返回。
    else window.history.replaceState(null, "", frame.previousURL);
  }
  return {
    frame, view: frame.view, parent: frame.parent?.view, navigate, back,
    direct: !!initialSource && !frame.parent && !frame.view?.position,
    saved: frame.filters,
  };
}
