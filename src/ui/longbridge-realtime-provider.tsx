"use client";

import { createContext, type ReactNode, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useState } from "react";
import { OWNER_LOCK_EVENT } from "@/shared/session-policy";
import type { AssetRefreshRegistration } from "./asset-refresh-provider";
import { lockOnUnauthorizedResponse } from "./owner-request-lock";
import { QuoteFeed, type QuoteScope, QuoteState, useQuoteStream } from "./use-longbridge-realtime";

const WorkbenchQuotes = createContext<(() => () => void) | null>(null);
export const InvalidateQuoteScope = createContext<(() => void) | null>(null);

export function useWorkbenchQuotes(registration?: AssetRefreshRegistration) {
  const enter = useContext(WorkbenchQuotes);
  useLayoutEffect(() => enter?.(), [enter, registration]);
  return useContext(QuoteState);
}

export function LongbridgeRealtimeProvider({ children }: { children: ReactNode }) {
  const [active, setActive] = useState(false);
  const [request, setRequest] = useState({ delayed: false });
  const [scope, setScope] = useState<QuoteScope | null>(null);
  const [interrupted, setInterrupted] = useState(false);
  const refresh = useCallback(() => setRequest({ delayed: false }), []);
  const disconnect = useCallback(() => {
    setInterrupted(true);
    setRequest({ delayed: true });
  }, []);
  const retry = useCallback(() => {
    setInterrupted(true);
    refresh();
  }, [refresh]);
  const invalidate = useCallback(() => {
    setScope(null);
    setInterrupted(false);
    refresh();
  }, [refresh]);
  // 切页时旧壳退出和新壳进入在同一轮提交，只有真正离开工作台才释放连接。
  const enter = useCallback(() => {
    setActive(true);
    refresh();
    return () => setActive(false);
  }, [refresh]);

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
    const timer = window.setTimeout(readScope, request.delayed ? 3000 : 0);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [active, request, disconnect]);

  useEffect(() => {
    if (!active) return;
    const lock = () => setActive(false);
    const foreground = () => {
      if (document.visibilityState === "visible") refresh();
    };
    const updates = typeof BroadcastChannel === "undefined" ? null : new BroadcastChannel("pad:portfolio");
    if (updates) updates.onmessage = event => { if (event.data === "changed") refresh(); };
    window.addEventListener(OWNER_LOCK_EVENT, lock);
    window.addEventListener("online", refresh);
    document.addEventListener("visibilitychange", foreground);
    return () => {
      updates?.close();
      window.removeEventListener(OWNER_LOCK_EVENT, lock);
      window.removeEventListener("online", refresh);
      document.removeEventListener("visibilitychange", foreground);
    };
  }, [active, refresh]);

  const key = useMemo(() => active && scope?.entries.length ? JSON.stringify(scope) : "",
    [active, scope]);
  const stream = useQuoteStream(key, interrupted, disconnect, invalidate);
  const feed = useMemo(() => ({ quotes: stream.quotes, retry }), [stream.quotes, retry]);
  const state = !active ? null : interrupted ? "reconnecting"
    : !scope ? "connecting" : scope.state === "available" ? stream.state : scope.state;
  return (
    <WorkbenchQuotes value={enter}>
      <QuoteState value={state}>
        <InvalidateQuoteScope value={invalidate}>
          <QuoteFeed value={feed}>{children}</QuoteFeed>
        </InvalidateQuoteScope>
      </QuoteState>
    </WorkbenchQuotes>
  );
}
