"use client";

import { createContext, type ReactNode, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { OWNER_LOCK_EVENT } from "@/shared/session-policy";
import type { AssetRefreshRegistration } from "./asset-refresh-provider";
import { lockOnUnauthorizedResponse } from "./owner-request-lock";
import { PausedQuotes, QuoteFeed, type LongbridgeRealtimeState, type QuoteScope, QuoteState, useQuoteStream } from "./use-longbridge-realtime";

const WorkbenchQuotes = createContext<(() => () => void) | null>(null);
export const InvalidateQuoteScope = createContext<(() => void) | null>(null);

export function useWorkbenchQuotes(registration?: AssetRefreshRegistration) {
  const enter = useContext(WorkbenchQuotes);
  useLayoutEffect(() => enter?.(), [enter, registration]);
  return useContext(QuoteState);
}

export function LongbridgeRealtimeProvider({ children }: { children: ReactNode }) {
  const [active, setActive] = useState(false);
  const failures = useRef(0);
  const [request, setRequest] = useState({ delay: 0 });
  const [reopening, setReopening] = useState(false);
  const [manual, setManual] = useState<"pending" | "failed" | null>(null);
  const [prolonged, setProlonged] = useState(false);
  const [scope, setScope] = useState<QuoteScope | null>(null);
  const [interrupted, setInterrupted] = useState(false);
  const refresh = useCallback(() => setRequest({ delay: 0 }), []);
  const recheck = useCallback(() => {
    if (!failures.current) refresh();
  }, [refresh]);
  const disconnect = useCallback(() => {
    setInterrupted(true);
    setReopening(true);
    setManual(value => value ? "failed" : null);
    setRequest({ delay: Math.min(3000 * 2 ** failures.current++, 30_000) });
  }, []);
  const retry = useCallback(() => {
    setManual("pending");
    setInterrupted(true);
    refresh();
  }, [refresh]);
  const invalidate = useCallback(() => {
    setScope(null);
    failures.current = 0;
    setReopening(false);
    setManual(null);
    setInterrupted(false);
    refresh();
  }, [refresh]);
  // 切页时旧壳退出和新壳进入在同一轮提交，只有真正离开工作台才释放连接。
  const enter = useCallback(() => {
    setActive(true);
    recheck();
    return () => setActive(false);
  }, [recheck]);

  useEffect(() => {
    if (!active) {
      setScope(null);
      setInterrupted(false);
      return;
    }
    const controller = new AbortController();
    async function readScope() {
      try {
        const response = await fetch("/api/asset-sources/stream/scope", {
          cache: "no-store", signal: AbortSignal.any([controller.signal, AbortSignal.timeout(15_000)]),
        });
        if (controller.signal.aborted || lockOnUnauthorizedResponse(response)) return;
        if (!response.ok) throw new Error();
        const next: QuoteScope = await response.json();
        if (!controller.signal.aborted) {
          setScope(next);
          setInterrupted(false);
        }
      } catch {
        if (!controller.signal.aborted) disconnect();
      }
    }
    // 上次读取失败后才安排重试，慢请求只有自身的超时限制。
    const timer = window.setTimeout(readScope, request.delay);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [active, request, disconnect]);

  useEffect(() => {
    if (!active) return;
    const lock = () => setActive(false);
    const foreground = () => {
      if (document.visibilityState === "visible") recheck();
    };
    const updates = typeof BroadcastChannel === "undefined" ? null : new BroadcastChannel("pad:portfolio");
    if (updates) updates.onmessage = event => { if (event.data === "changed") recheck(); };
    window.addEventListener(OWNER_LOCK_EVENT, lock);
    window.addEventListener("online", refresh);
    document.addEventListener("visibilitychange", foreground);
    return () => {
      updates?.close();
      window.removeEventListener(OWNER_LOCK_EVENT, lock);
      window.removeEventListener("online", refresh);
      document.removeEventListener("visibilitychange", foreground);
    };
  }, [active, refresh, recheck]);

  const key = useMemo(() => active && scope?.entries.length ? JSON.stringify(scope) : "",
    [active, scope]);
  const stream = useQuoteStream(key, interrupted, manual === "pending", disconnect, invalidate);
  const current = !active ? null : interrupted ? "reconnecting" : !scope ? "connecting"
    : scope.state !== "available" && (!scope.entries.length || stream.state === "ready")
      ? scope.state : stream.state;
  // 读取范围成功还不代表行情已恢复。跨重试保留中断状态，直到订阅确认结果。
  const recovering = current === "reconnecting" || (current === "connecting" && (reopening || !!manual));
  useEffect(() => {
    if (!recovering) {
      failures.current = 0;
      setReopening(false);
      setManual(null);
      setProlonged(false);
      return;
    }
    const timer = window.setTimeout(() => setProlonged(true), 8000);
    return () => window.clearTimeout(timer);
  }, [recovering]);
  useEffect(() => {
    if (current === "reconnecting" && !interrupted && manual === "pending") setManual("failed");
    if (manual !== "pending") return;
    const timer = window.setTimeout(() => setManual("failed"), 30_000);
    return () => window.clearTimeout(timer);
  }, [current, interrupted, manual]);
  const state: LongbridgeRealtimeState | null = !recovering ? current
    : manual === "pending" ? "retrying" : manual === "failed" ? "retry-failed"
    : prolonged ? "unavailable" : "reconnecting";
  const paused = useMemo(() => {
    const result = new Map<string, Set<string>>();
    for (const [id, symbol, selector] of scope?.entries ?? []) {
      if (!interrupted && !stream.unconfirmed.has(selector)) continue;
      const symbols = result.get(id) ?? new Set<string>();
      symbols.add(symbol);
      result.set(id, symbols);
    }
    return result;
  }, [scope, interrupted, stream.unconfirmed]);
  const feed = useMemo(() => ({ quotes: stream.quotes, statuses: stream.statuses, paused, scope, retry }),
    [stream.quotes, stream.statuses, paused, scope, retry]);
  return (
    <WorkbenchQuotes value={enter}>
      <QuoteState value={state}>
        <InvalidateQuoteScope value={invalidate}>
          <QuoteFeed value={feed}>
            <PausedQuotes value={paused}>{children}</PausedQuotes>
          </QuoteFeed>
        </InvalidateQuoteScope>
      </QuoteState>
    </WorkbenchQuotes>
  );
}
