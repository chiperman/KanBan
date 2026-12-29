"use client";

import { useCallback, useEffect, useEffectEvent, useMemo, useRef, useState } from "react";

import {
  applyLongbridgeRealtimeQuotes,
  type ReceivedQuote,
  mergeLongbridgeQuote,
  parseLongbridgeRealtimeQuote,
} from "@/domain/longbridge-realtime";
import { longbridgeQuoteSymbols } from "@/domain/longbridge-symbols";
import type { WorkbenchSource } from "@/domain/asset-sources";
import { tzzbQuoteSymbols } from "@/domain/tzzb-holdings";
import { applyTzzbQuotes, isLocalTzzbSource, validTzzbQuoteTime, type LocalTzzbSource } from "./tzzb-sources";

export type LongbridgeRealtimeState =
  | "idle"
  | "connecting"
  | "ready"
  | "reconnecting"
  | "authentication-required"
  | "cli-unavailable"
  | "unavailable";

export type PortfolioRealtime = ReturnType<typeof useLongbridgeRealtime<WorkbenchSource>>;

type QuoteBatch = { key: string; quotes: Map<string, ReceivedQuote> };
const EMPTY_QUOTES: ReadonlyMap<string, ReceivedQuote> = new Map();
// 给 1.2 秒金额动画留出播放与停顿时间。
const QUOTE_BATCH_MS = 2_000;

export function useLongbridgeRealtime<T extends WorkbenchSource>(
  sources: T[],
  enabled = true,
  { immediateInitialQuotes = false }: { immediateInitialQuotes?: boolean } = {},
) {
  const publishFirstQuote = useEffectEvent(() => immediateInitialQuotes);
  const [state, setState] = useState<LongbridgeRealtimeState>("idle");
  const [retryKey, setRetryKey] = useState(0);
  const [batch, setBatch] = useState<QuoteBatch>(() => ({ key: "", quotes: new Map() }));
  const latest = useRef<QuoteBatch>({ key: "", quotes: new Map() });
  const stateRef = useRef(state);
  stateRef.current = state;
  const { subscriptionKey, symbolsKey, tzzbKey } = useMemo(() => {
    const connected = sources.filter((source) =>
      enabled && source.kind === "longbridge" && source.lifecycle !== "disconnected",
    );
    const symbols = new Set(longbridgeQuoteSymbols(connected.flatMap(source => source.snapshot.holdings)));
    const local = connected.length ? sources.find((source): source is T & LocalTzzbSource =>
      isLocalTzzbSource(source) && !source.sync.error && source.lifecycle !== "disconnected") : undefined;
    const extra = local ? tzzbQuoteSymbols(local.tzzb) : [];
    for (const symbol of extra) symbols.add(symbol);
    const symbolsKey = [...symbols].sort().join(",");
    const tzzbKey = extra.sort().join(",");
    const subscriptionKey = symbolsKey ? JSON.stringify([connected.map(source => source.id).sort(), symbolsKey, tzzbKey]) : "";
    return { subscriptionKey, symbolsKey, tzzbKey };
  }, [sources, enabled]);

  useEffect(() => {
    if (latest.current.key !== subscriptionKey) {
      latest.current = { key: subscriptionKey, quotes: new Map() };
      setBatch({ key: subscriptionKey, quotes: new Map() });
    }
    if (!subscriptionKey) {
      setState("idle");
      return;
    }
    const symbols = new Set(symbolsKey.split(","));
    const tzzbSymbols = new Set(tzzbKey.split(","));
    let timer: ReturnType<typeof setTimeout> | undefined;
    let lastMessageAt = Date.now();
    setState("connecting");
    const stream = new EventSource("/api/asset-sources/stream" + (tzzbKey ? "?tzzb=1" : ""));
    const handleQuote = (event: Event) => {
      try {
        const incoming = parseLongbridgeRealtimeQuote(JSON.parse((event as MessageEvent<string>).data));
        if (!incoming || !symbols.has(incoming.symbol)) return;
        const observedAt = new Date().toISOString();
        if (tzzbSymbols.has(incoming.symbol) && validTzzbQuoteTime({ quote: incoming, observedAt }) === null) return;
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
        latest.current.quotes.set(quote.symbol, { quote, observedAt });
        // 持仓表首条行情或首次补齐参考价时立即显示，后续仍按固定窗口合并。
        if (publishFirstQuote() &&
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
    const handleError = () => setState((current) =>
      current === "authentication-required" || current === "cli-unavailable"
        ? current : "reconnecting",
    );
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
      stream.removeEventListener("quote", handleQuote);
      stream.removeEventListener("heartbeat", handleHeartbeat);
      stream.removeEventListener("stream-status", handleStatus);
      stream.removeEventListener("error", handleError);
      stream.close();
    };
  }, [subscriptionKey, symbolsKey, tzzbKey, retryKey]);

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

  const liveSources = useMemo(() => {
    if (batch.key !== subscriptionKey || batch.quotes.size === 0) return sources;
    return sources.map(source => {
      if (source.lifecycle === "disconnected") return source;
      if (tzzbKey && isLocalTzzbSource(source)) return applyTzzbQuotes(source, batch.quotes);
      return applyLongbridgeRealtimeQuotes(source, batch.quotes);
    });
  }, [batch, sources, subscriptionKey, tzzbKey]);

  const retry = useCallback(() => {
    setState("connecting");
    setRetryKey((current) => current + 1);
  }, []);

  return useMemo(() => ({
    active: subscriptionKey !== "",
    liveSources,
    quotes: batch.key === subscriptionKey ? batch.quotes as ReadonlyMap<string, ReceivedQuote> : EMPTY_QUOTES,
    state,
    retry,
  }), [subscriptionKey, liveSources, batch, state, retry]);
}
