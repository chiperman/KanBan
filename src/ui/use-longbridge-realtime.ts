"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";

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

type RealtimeSource = Pick<AssetSourceSummary, "id" | "accountId" | "kind" | "lifecycle" | "snapshot">;
type QuoteBatch = { key: string; quotes: Map<string, ReceivedQuote> };
const EMPTY_QUOTES: ReadonlyMap<string, ReceivedQuote> = new Map();
const QUOTE_BATCH_MS = 1_000;

export function useLongbridgeRealtime<T extends RealtimeSource>(sources: T[]) {
  const [state, setState] = useState<LongbridgeRealtimeState>("idle");
  const [retryKey, setRetryKey] = useState(0);
  const [batch, setBatch] = useState<QuoteBatch>(() => ({ key: "", quotes: new Map() }));
  const latest = useRef({ key: "", quotes: new Map<string, ReceivedQuote>(), dirty: false, publishedAt: -Infinity });
  const stateRef = useRef(state);
  stateRef.current = state;
  const { subscriptionKey, symbolsKey } = useMemo(() => {
    const connected = sources.filter((source) =>
      source.kind === "longbridge" && source.lifecycle !== "disconnected",
    );
    const symbols = longbridgeQuoteSymbols(connected.flatMap(source => source.snapshot.holdings)).sort().join(",");
    const accounts = connected.map(source => [source.id, source.accountId]).sort(([a], [b]) => a.localeCompare(b));
    return {
      subscriptionKey: symbols ? JSON.stringify([accounts, symbols]) : "",
      symbolsKey: symbols,
    };
  }, [sources]);

  useEffect(() => {
    if (latest.current.key !== subscriptionKey) {
      latest.current = { key: subscriptionKey, quotes: new Map(), dirty: false, publishedAt: -Infinity };
      setBatch({ key: subscriptionKey, quotes: new Map() });
    }
    if (!subscriptionKey) {
      setState("idle");
      return;
    }
    const symbols = new Set(symbolsKey.split(","));
    let timer: ReturnType<typeof setTimeout> | undefined;
    const pending = latest.current;
    let frame: number | undefined;
    function cancel() {
      clearTimeout(timer);
      timer = undefined;
      if (frame !== undefined) cancelAnimationFrame(frame);
      frame = undefined;
    }
    function publish() {
      cancel();
      if (!pending.dirty || document.hidden) return;
      pending.dirty = false;
      pending.publishedAt = performance.now();
      setBatch({ key: subscriptionKey, quotes: new Map(pending.quotes) });
    }
    // 首次报价和补齐昨收合并到同一帧。后续按上次实际发布计时，空闲不轮询。
    function schedule(immediate = false) {
      if (!pending.dirty || document.hidden || frame !== undefined) return;
      const delay = QUOTE_BATCH_MS - (performance.now() - pending.publishedAt);
      if (immediate || delay <= 0) {
        cancel();
        frame = requestAnimationFrame(publish);
      } else if (timer === undefined) {
        timer = setTimeout(publish, Math.ceil(delay));
      }
    }
    function visibilityChanged() {
      if (document.hidden) cancel();
      else schedule(true);
    }
    document.addEventListener("visibilitychange", visibilityChanged);
    schedule();
    let lastMessageAt = Date.now();
    setState("connecting");
    const stream = new EventSource("/api/asset-sources/stream");
    const handleQuote = (event: Event) => {
      try {
        const incoming = parseLongbridgeRealtimeQuote(JSON.parse((event as MessageEvent<string>).data));
        if (!incoming || !symbols.has(incoming.symbol)) return;
        const previous = pending.quotes.get(incoming.symbol)?.quote;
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
        pending.quotes.set(quote.symbol, { quote, observedAt: new Date().toISOString() });
        pending.dirty = true;
        schedule(!previous || (previous.prev_close === undefined && quote.prev_close !== undefined));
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
      document.removeEventListener("visibilitychange", visibilityChanged);
      cancel();
      window.clearInterval(watchdog);
      stream.removeEventListener("quote", handleQuote);
      stream.removeEventListener("heartbeat", handleHeartbeat);
      stream.removeEventListener("stream-status", handleStatus);
      stream.removeEventListener("error", handleError);
      stream.close();
    };
  }, [subscriptionKey, symbolsKey, retryKey]);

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
    const live = sources.map(source => source.lifecycle === "disconnected"
      ? source : applyLongbridgeRealtimeQuotes(source, batch.quotes));
    return live.some((source, index) => source !== sources[index]) ? live : sources;
  }, [batch, sources, subscriptionKey]);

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
