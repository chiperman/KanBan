"use client";

import { useRouter } from "next/navigation";
import { createContext, createElement, type ReactNode, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";

import {
  applyLongbridgeRealtimeQuotes,
  type ReceivedQuote,
  mergeLongbridgeQuote,
  parseLongbridgeRealtimeQuote,
} from "@/domain/longbridge-realtime";
import { longbridgeQuoteSymbols } from "@/domain/longbridge-symbols";
import type { WorkbenchSource } from "@/domain/asset-sources";
import type { AssetSourceSummary } from "@/server/ports";

export type LongbridgeRealtimeState =
  | "idle"
  | "connecting"
  | "ready"
  | "reconnecting"
  | "authentication-required"
  | "cli-unavailable"
  | "unavailable";

export type PortfolioRealtime = ReturnType<typeof useLongbridgeRealtime<WorkbenchSource>>;

type RealtimeSource = Pick<AssetSourceSummary, "id" | "kind" | "lifecycle" | "snapshot">;
type QuoteBatch = { key: string; quotes: Map<string, ReceivedQuote> };
const EMPTY_QUOTES: ReadonlyMap<string, ReceivedQuote> = new Map();
// 给 1.2 秒金额动画留出播放与停顿时间。
const QUOTE_BATCH_MS = 2_000;

const Register = createContext<(version: string) => void>(() => {});
const Status = createContext<LongbridgeRealtimeState | undefined>(undefined);
const Feed = createContext({ quotes: EMPTY_QUOTES, retry: () => {} });

export function useRealtimeStatus() {
  return useContext(Status);
}

// 仅通过鉴权的工作台注册。切页时旧页面释放和新页面注册在同一次提交中合并。
export function RealtimeScope({ version }: { version: string }) {
  const register = useContext(Register);
  useLayoutEffect(() => {
    register(version);
    return () => register("");
  }, [register, version]);
  return null;
}

export function LongbridgeRealtimeProvider({ children }: { children: ReactNode }) {
  const router = useRouter();
  const [subscriptionKey, register] = useState("");
  const [state, setState] = useState<LongbridgeRealtimeState>("idle");
  const [retryKey, setRetryKey] = useState(0);
  const [batch, setBatch] = useState<QuoteBatch>(() => ({ key: "", quotes: new Map() }));
  const latest = useRef<QuoteBatch>({ key: "", quotes: new Map() });
  const stateRef = useRef(state);
  stateRef.current = state;
  useEffect(() => {
    if (latest.current.key !== subscriptionKey) {
      latest.current = { key: subscriptionKey, quotes: new Map() };
      setBatch({ key: subscriptionKey, quotes: new Map() });
    }
    if (!subscriptionKey) {
      setState("idle");
      return;
    }
    const symbols = new Set<string>();
    let timer: ReturnType<typeof setTimeout> | undefined;
    let lastMessageAt = Date.now();
    setState("connecting");
    const stream = new EventSource("/api/asset-sources/stream");
    // 当前页可能来自路由缓存。服务端确认订阅范围后才接收报价。
    const invalidate = () => {
      stream.close();
      register("");
      router.refresh();
    };
    const configure = (event: Event) => {
      try {
        const scope = JSON.parse((event as MessageEvent<string>).data);
        if (scope.version !== subscriptionKey) return invalidate();
        symbols.clear();
        for (const symbol of scope.symbols) symbols.add(symbol);
      } catch {
        invalidate();
      }
    };
    const handleQuote = (event: Event) => {
      try {
        const incoming = parseLongbridgeRealtimeQuote(JSON.parse((event as MessageEvent<string>).data));
        if (!incoming || !symbols.has(incoming.symbol)) return;
        const previous = latest.current.quotes.get(incoming.symbol)?.quote;
        const quote = mergeLongbridgeQuote(previous, incoming, "push");
        if (!quote) return;
        lastMessageAt = Date.now();
        if (previous) {
          if (previous.last_done === quote.last_done && previous.timestamp === quote.timestamp &&
            previous.prev_close === quote.prev_close && previous.trade_status === quote.trade_status &&
            previous.trade_session === quote.trade_session && previous.open === quote.open &&
            previous.high === quote.high && previous.low === quote.low &&
            previous.volume === quote.volume && previous.turnover === quote.turnover) return;
        }
        latest.current.quotes.set(quote.symbol, { quote, observedAt: new Date().toISOString() });
        // 持仓表首条行情或首次补齐参考价时立即显示，后续仍按固定窗口合并。
        if (["/assets", "/asset-sources"].includes(window.location.pathname) &&
          (!previous || (previous.prev_close === undefined && quote.prev_close !== undefined))) {
          setBatch({ key: subscriptionKey, quotes: new Map(latest.current.quotes) });
          return;
        }
        // 固定窗口合并行情，持续推送时也按时显示最新值。重连保留已收到的行情。
        if (timer === undefined) {
          timer = setTimeout(() => {
            timer = undefined;
            setBatch({ key: subscriptionKey, quotes: new Map(latest.current.quotes) });
          }, QUOTE_BATCH_MS);
        }
      } catch {
        // 单条异常消息不影响后续行情。
      }
    };
    const handleHeartbeat = () => {
      lastMessageAt = Date.now();
    };
    const handleStatus = (event: Event) => {
      try {
        const status = JSON.parse((event as MessageEvent<string>).data) as { state?: string; code?: string };
        lastMessageAt = Date.now();
        if (status.state === "connecting") setState("connecting");
        else if (status.state === "ready") setState("ready");
        else if (status.state === "error") {
          setState(status.code === "authentication-required"
            ? "authentication-required"
            : status.code === "cli-unavailable" ? "cli-unavailable" : "unavailable");
        }
      } catch {
        setState("unavailable");
      }
    };
    const handleError = () => {
      // EventSource 不公开 HTTP 状态。永久关闭时丢弃缓存，重新通过页面鉴权。
      if (stream.readyState === EventSource.CLOSED) {
        if (timer !== undefined) clearTimeout(timer);
        latest.current = { key: subscriptionKey, quotes: new Map() };
        setBatch({ key: subscriptionKey, quotes: new Map() });
        setState("unavailable");
        router.refresh();
        return;
      }
      setState(current => current === "authentication-required" || current === "cli-unavailable"
        ? current : "reconnecting");
    };
    stream.addEventListener("ready", configure);
    stream.addEventListener("subscription-changed", invalidate);
    stream.addEventListener("quote", handleQuote);
    stream.addEventListener("heartbeat", handleHeartbeat);
    stream.addEventListener("stream-status", handleStatus);
    stream.addEventListener("error", handleError);
    const watchdog = window.setInterval(() => {
      if (stateRef.current !== "ready" && stateRef.current !== "connecting") return;
      if (Date.now() - lastMessageAt < 45_000) return;
      setState("reconnecting");
      setRetryKey((current) => current + 1);
    }, 15_000);
    return () => {
      if (timer !== undefined) clearTimeout(timer);
      window.clearInterval(watchdog);
      stream.removeEventListener("ready", configure);
      stream.removeEventListener("subscription-changed", invalidate);
      stream.removeEventListener("quote", handleQuote);
      stream.removeEventListener("heartbeat", handleHeartbeat);
      stream.removeEventListener("stream-status", handleStatus);
      stream.removeEventListener("error", handleError);
      stream.close();
    };
  }, [subscriptionKey, retryKey, router]);

  useEffect(() => {
    if (!subscriptionKey) return;
    let lastAttempt = 0;
    const reconnect = () => {
      if (document.visibilityState === "hidden") return;
      if (stateRef.current !== "reconnecting" && stateRef.current !== "unavailable") return;
      if (Date.now() - lastAttempt < 5_000) return;
      lastAttempt = Date.now();
      setState("connecting");
      setRetryKey((current) => current + 1);
    };
    document.addEventListener("visibilitychange", reconnect);
    window.addEventListener("focus", reconnect);
    window.addEventListener("online", reconnect);
    return () => {
      document.removeEventListener("visibilitychange", reconnect);
      window.removeEventListener("focus", reconnect);
      window.removeEventListener("online", reconnect);
    };
  }, [subscriptionKey]);

  const retry = useCallback(() => {
    setState("connecting");
    setRetryKey((current) => current + 1);
  }, []);
  const quotes = batch.key === subscriptionKey ? batch.quotes : EMPTY_QUOTES;
  const feed = useMemo(() => ({ quotes, retry }), [quotes, retry]);
  const status = subscriptionKey ? batch.key === subscriptionKey ? state : "connecting" : undefined;
  return createElement(Register.Provider, { value: register },
    createElement(Status.Provider, { value: status },
      createElement(Feed.Provider, { value: feed }, children)));
}

export function useLongbridgeRealtime<T extends RealtimeSource>(sources: T[]) {
  const status = useRealtimeStatus();
  const { quotes: shared, retry } = useContext(Feed);
  const eligible = useMemo(() => sources.some(source => source.kind === "longbridge" &&
    source.lifecycle !== "disconnected" && longbridgeQuoteSymbols(source.snapshot.holdings).length > 0), [sources]);
  const active = eligible && status !== undefined;
  const quotes = active ? shared : EMPTY_QUOTES;
  const liveSources = useMemo(() => {
    if (!quotes.size) return sources;
    return sources.map(source => source.kind !== "longbridge" || source.lifecycle === "disconnected"
      ? source : applyLongbridgeRealtimeQuotes(source, quotes));
  }, [quotes, sources]);
  return useMemo(() => ({
    active, liveSources, quotes, state: active ? status : "idle" as const, retry,
  }), [active, liveSources, quotes, status, retry]);
}
