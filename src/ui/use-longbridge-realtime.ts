"use client";

import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";

import {
  applyLongbridgeRealtimeQuotes,
  type ReceivedQuote,
  mergeLongbridgeQuote,
  parseLongbridgeRealtimeQuote,
} from "@/domain/longbridge-realtime";
import { longbridgeQuoteSymbols, quoteSelector } from "@/domain/longbridge-symbols";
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

export const WorkbenchQuoteStatus = createContext<((state: LongbridgeRealtimeState | null) => void) | null>(null);

export type PortfolioRealtime = ReturnType<typeof useLongbridgeRealtime<WorkbenchSource>>;

type RealtimeSource = Pick<AssetSourceSummary, "id" | "accountId" | "kind" | "lifecycle" | "snapshot">;
type SourceQuotes = ReadonlyMap<string, ReadonlyMap<string, ReceivedQuote>>;
type QuoteBatch = { key: string; quotes: SourceQuotes };
const EMPTY_QUOTES: SourceQuotes = new Map();
const QUOTE_BATCH_MS = 1_000;

export function useLongbridgeRealtime<T extends RealtimeSource>(sources: T[]) {
  const [connection, setConnection] = useState<LongbridgeRealtimeState>("idle");
  const [retryKey, setRetryKey] = useState(0);
  const [batch, setBatch] = useState<QuoteBatch>(() => ({ key: "", quotes: new Map() }));
  const latest = useRef({ key: "", quotes: new Map<string, Map<string, ReceivedQuote>>(), dirty: false, publishedAt: -Infinity });
  const subscriptionKey = useMemo(() => {
    const entries = sources.flatMap(source =>
      source.kind === "longbridge" && source.lifecycle !== "disconnected"
        ? longbridgeQuoteSymbols(source.snapshot.holdings).map(symbol => [source.id, source.accountId, symbol])
        : []);
    return entries.length ? JSON.stringify(entries.sort()) : "";
  }, [sources]);

  const state = !subscriptionKey ? "idle"
    : batch.key !== subscriptionKey || connection === "idle" ? "connecting" : connection;
  const stateRef = useRef<LongbridgeRealtimeState>(state);
  stateRef.current = state;
  const report = useContext(WorkbenchQuoteStatus);
  useLayoutEffect(() => {
    report?.(state);
    return () => report?.(null);
  }, [report, state]);

  useEffect(() => {
    if (latest.current.key !== subscriptionKey) {
      latest.current = { key: subscriptionKey, quotes: new Map(), dirty: false, publishedAt: -Infinity };
      setBatch({ key: subscriptionKey, quotes: new Map() });
    }
    if (!subscriptionKey) {
      setConnection("idle");
      return;
    }
    const entries: [string, string, string][] = JSON.parse(subscriptionKey);
    const symbols = new Map<string, Set<string>>();
    for (const [sourceId, , symbol] of entries) {
      const held = symbols.get(sourceId) ?? new Set<string>();
      held.add(symbol);
      symbols.set(sourceId, held);
    }
    let timer: ReturnType<typeof setTimeout> | undefined;
    const pending = latest.current;
    function snapshot() {
      const quotes = new Map([...pending.quotes].map(([id, values]) => [id, new Map(values)]));
      setBatch({ key: subscriptionKey, quotes });
    }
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
      snapshot();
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
    setConnection("connecting");
    let stream: EventSource | undefined;
    let disposed = false;
    const handleQuote = (event: Event) => {
      try {
        const { sourceId, quote: raw } = JSON.parse((event as MessageEvent<string>).data);
        const incoming = parseLongbridgeRealtimeQuote(raw);
        if (!incoming || !symbols.get(sourceId)?.has(incoming.symbol)) return;
        const prices = pending.quotes.get(sourceId) ?? new Map<string, ReceivedQuote>();
        const previous = prices.get(incoming.symbol)?.quote;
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
        pending.quotes.set(sourceId, prices);
        prices.set(quote.symbol, { quote, observedAt: new Date().toISOString() });
        pending.dirty = true;
        schedule(!previous || (previous.prev_close === undefined && quote.prev_close !== undefined));
      } catch {
        // 单条异常消息不影响后续行情。
      }
    };
    const handleHeartbeat = () => {
      lastMessageAt = Date.now();
    };
    // 每个行情来源单独报告就绪。后到的成功不能掩盖另一条订阅的失败。
    const statuses = new Map<string, LongbridgeRealtimeState>();
    const handleStatus = (event: Event) => {
      try {
        const { sourceId, state, code } = JSON.parse((event as MessageEvent<string>).data) as {
          sourceId: string; state?: string; code?: string;
        };
        if (!symbols.has(sourceId)) return;
        lastMessageAt = Date.now();
        if (state === "connecting" || state === "ready") statuses.set(sourceId, state);
        else {
          if (code === "authentication-required") {
            pending.quotes.delete(sourceId);
            snapshot();
          }
          statuses.set(sourceId, code === "authentication-required" || code === "cli-unavailable" ? code : "unavailable");
        }
        const states = [...statuses.values()];
        const failure = states.find(value => value !== "ready" && value !== "connecting");
        const ready = states.length === symbols.size && states.every(value => value === "ready");
        setConnection(failure ?? (ready ? "ready" : "connecting"));
      } catch {
        statuses.clear();
        setConnection("unavailable");
      }
    };
    const handleError = () => {
      statuses.clear();
      setConnection(current =>
        current === "authentication-required" || current === "cli-unavailable"
          ? current : stream?.readyState === EventSource.CLOSED ? "unavailable" : "reconnecting");
    };
    void Promise.all(entries.map(entry => quoteSelector(...entry))).then(keys => {
      if (disposed) return;
      stream = new EventSource("/api/asset-sources/stream?scope=" + keys.join("."));
      stream.addEventListener("quote", handleQuote);
      stream.addEventListener("heartbeat", handleHeartbeat);
      stream.addEventListener("stream-status", handleStatus);
      stream.addEventListener("error", handleError);
    }).catch(() => { if (!disposed) setConnection("unavailable"); });
    const watchdog = window.setInterval(() => {
      if (stateRef.current !== "ready" && stateRef.current !== "connecting") return;
      if (Date.now() - lastMessageAt < 45_000) return;
      setConnection("reconnecting");
      setRetryKey((current) => current + 1);
    }, 15_000);
    return () => {
      document.removeEventListener("visibilitychange", visibilityChanged);
      cancel();
      window.clearInterval(watchdog);
      stream?.removeEventListener("quote", handleQuote);
      stream?.removeEventListener("heartbeat", handleHeartbeat);
      stream?.removeEventListener("stream-status", handleStatus);
      stream?.removeEventListener("error", handleError);
      disposed = true;
      stream?.close();
    };
  }, [subscriptionKey, retryKey]);

  useEffect(() => {
    if (!subscriptionKey) return;
    let lastAttempt = 0;
    const reconnect = () => {
      if (document.visibilityState === "hidden") return;
      if (stateRef.current !== "reconnecting" && stateRef.current !== "unavailable") return;
      if (Date.now() - lastAttempt < 5_000) return;
      lastAttempt = Date.now();
      setConnection("connecting");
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
    const live = sources.map(source => {
      const quotes = batch.quotes.get(source.id);
      return source.lifecycle === "disconnected" || !quotes ? source : applyLongbridgeRealtimeQuotes(source, quotes);
    });
    return live.some((source, index) => source !== sources[index]) ? live : sources;
  }, [batch, sources, subscriptionKey]);

  const retry = useCallback(() => {
    setConnection("connecting");
    setRetryKey((current) => current + 1);
  }, []);

  return useMemo(() => ({
    active: subscriptionKey !== "",
    liveSources,
    quotes: batch.key === subscriptionKey ? batch.quotes : EMPTY_QUOTES,
    state,
    retry,
  } as const), [subscriptionKey, liveSources, batch, state, retry]);
}
