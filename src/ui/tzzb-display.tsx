"use client";

import { createContext, useContext, useMemo, type ReactNode } from "react";
import type { WorkbenchSource } from "@/domain/asset-sources";
import { tzzbTarget } from "@/domain/tzzb-holdings";
import type { TzzbStatus } from "@/shared/tzzb-preview";
import { useTzzbConnection } from "./tzzb-connection";
import { tzzbDisplaySource, type LocalTzzbSource } from "./tzzb-sources";

const CurrentTzzb = createContext<LocalTzzbSource | null>(null);

export function TzzbDisplay({ target, initial, children }: {
  target: Pick<WorkbenchSource, "id" | "accountId">;
  initial: TzzbStatus;
  children: ReactNode;
}) {
  const { state } = useTzzbConnection(initial);
  const status = state.phase === "connected" ? state.status : null;
  const source = useMemo(() => status && tzzbDisplaySource(target, status), [target, status]);
  return <CurrentTzzb value={source}>{children}</CurrentTzzb>;
}

export function useTzzbSource() {
  return useContext(CurrentTzzb);
}

/** Do not add a new source, touch refresh registration or alter the inputs to the ledger. */
export function useTzzbSources(sources: WorkbenchSource[], enabled = true) {
  const replacement = useTzzbSource();
  return useMemo(() => {
    if (!enabled || !replacement) return sources;
    const target = tzzbTarget(sources);
    if (target?.id !== replacement.id || target.accountId !== replacement.accountId) return sources;
    return sources.map(source => source.id === replacement.id ? replacement : source);
  }, [sources, replacement, enabled]);
}
