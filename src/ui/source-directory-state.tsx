"use client";

import { createContext, useContext, useState, type ReactNode } from "react";

export type SortKey = "amount" | "change";
export type SourceFilter = "all" | "auto" | "manual" | "onDemand";

function useDirectoryControls() {
  const [filter, setFilter] = useState<SourceFilter>("all");
  const [query, setQuery] = useState("");
  const [sort, setSort] = useState<{ key: SortKey; descending: boolean }>({ key: "amount", descending: true });
  return { filter, setFilter, query, setQuery, sort, setSort };
}

const DirectoryState = createContext<ReturnType<typeof useDirectoryControls> | null>(null);

// 只在来源页与下级页面之间保留搜索和排序，不把账户关键词放进 URL 或本机存储。
export function SourceDirectoryState({ children }: { children: ReactNode }) {
  const controls = useDirectoryControls();
  return <DirectoryState.Provider value={controls}>{children}</DirectoryState.Provider>;
}

export function useSourceDirectoryState() {
  const controls = useContext(DirectoryState);
  if (!controls) throw new Error("缺少来源管理布局");
  return controls;
}
