"use client";

import { useSearchParams } from "next/navigation";
import { createContext, useContext, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { OWNER_LOCK_EVENT } from "@/shared/session-policy";
import type { SourceCategory } from "./model";

export type TableBookmark = { expanded: string | null; size: string; page: number; scope: string };
type Filters = {
  query: string;
  accountQuery: string;
  selected: string[];
  category: SourceCategory | null;
  small: boolean;
  ascending: boolean;
  list: TableBookmark;
  account: TableBookmark;
};
type View = { source?: string; position?: string };
type Frame = {
  view: View;
  parent?: Frame;
  scroll: number;
  previousURL: string;
  filters: Filters;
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

export function useHoldingsNavigation() {
  const params = useSearchParams();
  const frames = useContext(HistoryContext)!;
  const key = params.get("detail");
  const frame = key ? frames.get(key) : undefined;
  const initialSource = params.get("source");
  const root: View | undefined = initialSource ? { source: initialSource } : undefined;
  const view = frame?.view ?? root;
  const previous = useRef(frame);
  useLayoutEffect(() => {
    const prior = previous.current;
    previous.current = frame;
    if (prior === frame) return;
    const top = prior && prior.parent === frame ? prior.scroll : 0;
    window.scrollTo({ top, behavior: "instant" });
  }, [frame]);

  function navigate(view: View, filters: Filters, replace: boolean) {
    const url = new URL(window.location.href);
    const id = crypto.randomUUID();
    const previousURL = url.pathname + url.search;
    url.searchParams.set("detail", id);
    frames.set(id, {
      view, filters,
      parent: replace ? frame?.parent : frame,
      previousURL: replace && frame ? frame.previousURL : previousURL,
      scroll: replace && frame ? frame.scroll : window.scrollY,
    });
    if (replace) {
      if (key) frames.delete(key);
      window.history.replaceState({ holdingsFrame: id }, "", url);
    } else {
      window.history.pushState({ holdingsFrame: id }, "", url);
    }
  }
  function back() {
    if (!frame) return;
    if (window.history.state?.holdingsFrame === key) window.history.back();
    // 从来源设置回到详情后，前一个浏览器条目是设置页，此时按原来的父级路径返回。
    else window.history.replaceState(null, "", frame.previousURL);
  }
  return {
    view, parent: frame?.parent?.view ?? root, navigate, back,
    direct: !!root && !frame?.parent && !view?.position,
    saved: frame?.filters,
  };
}
