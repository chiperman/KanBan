"use client";

import { createContext, useContext, useEffect, useMemo, useRef, useState } from "react";

import {
  applyLongbridgeRealtimeQuotes,
  type ReceivedQuote,
  mergeLongbridgeQuote,
  parseLongbridgeRealtimeQuote,
} from "@/domain/longbridge-realtime";
import type { WorkbenchSource } from "@/domain/asset-sources";
import type { AssetSourceSummary } from "@/server/ports";

export type LongbridgeRealtimeState =
  | "idle"
  | "disabled"
  | "forbidden"
  | "connecting"
  | "ready"
  | "reconnecting"
  | "authentication-required"
  | "cli-unavailable"
  | "unavailable";

export type PortfolioRealtime = ReturnType<typeof useLongbridgeRealtime<WorkbenchSource>>;

type RealtimeSource = Pick<AssetSourceSummary, "id" | "accountId" | "kind" | "lifecycle" | "snapshot">;
type SourceQuotes = ReadonlyMap<string, ReadonlyMap<string, ReceivedQuote>>;
type QuoteBatch = { key: string; quotes: SourceQuotes };
const EMPTY_QUOTES: SourceQuotes = new Map();
const QUOTE_BATCH_MS = 1_000;

export type QuoteScope = {
  state: "available" | "disabled" | "idle" | "forbidden";
  entries: [sourceId: string, symbol: string, selector: string][];
  revision: string;
};

export const QuoteState = createContext<LongbridgeRealtimeState | null>(null);
export const QuoteFeed = createContext<{ quotes: SourceQuotes; retry(): void } | null>(null);

export function useQuoteStream(
  subscriptionKey: string,
  paused: boolean,
  onDisconnect: () => void,
  onInvalidated: () => void,
) {
  const [connection, setConnection] = useState<LongbridgeRealtimeState>("idle");
  const [batch, setBatch] = useState<QuoteBatch>(() => ({ key: "", quotes: new Map() }));
  const latest = useRef({ key: "", quotes: new Map<string, Map<string, ReceivedQuote>>(), dirty: false, publishedAt: -Infinity });
  const state = !subscriptionKey ? "idle"
    : batch.key !== subscriptionKey || connection === "idle" ? "connecting" : connection;

  useEffect(() => {
    if (latest.current.key !== subscriptionKey) {
      latest.current = { key: subscriptionKey, quotes: new Map(), dirty: false, publishedAt: -Infinity };
      setBatch({ key: subscriptionKey, quotes: new Map() });
    }
    if (!subscriptionKey || paused) {
      setConnection("idle");
      return;
    }
    const { entries, revision }: QuoteScope = JSON.parse(subscriptionKey);
    const symbols = new Map<string, Set<string>>();
    for (const [sourceId, symbol] of entries) {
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
    let recovery: number | undefined;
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
        // 插件会自行恢复短暂故障。若进程已退出，SSE 心跳仍在，需要重建订阅。
        if (!states.includes("unavailable")) {
          window.clearTimeout(recovery);
          recovery = undefined;
        } else {
          recovery ??= window.setTimeout(disconnect, 8000);
        }
        const failure = states.find(value => value !== "ready" && value !== "connecting");
        const ready = states.length === symbols.size && states.every(value => value === "ready");
        setConnection(failure ?? (ready ? "ready" : "connecting"));
      } catch {
        statuses.clear();
        setConnection("unavailable");
      }
    };
    const params = new URLSearchParams({ scope: entries.map(entry => entry[2]).join("."), revision });
    const stream = new EventSource("/api/asset-sources/stream?" + params);
    let closed = false;
    function close() {
      closed = true;
      stream.removeEventListener("quote", handleQuote);
      stream.removeEventListener("heartbeat", handleHeartbeat);
      stream.removeEventListener("stream-status", handleStatus);
      stream.removeEventListener("scope-invalidated", invalidate);
      stream.removeEventListener("error", disconnect);
      stream.close();
      window.clearTimeout(recovery);
      document.removeEventListener("visibilitychange", visibilityChanged);
      window.removeEventListener("offline", disconnect);
      cancel();
      window.clearInterval(watchdog);
    }
    function disconnect() {
      if (closed) return;
      close();
      setConnection("reconnecting");
      onDisconnect();
    }
    function invalidate() {
      if (closed) return;
      close();
      onInvalidated();
    }
    const watchdog = window.setInterval(() => {
      if (Date.now() - lastMessageAt >= 45_000) disconnect();
    }, 15_000);
    window.addEventListener("offline", disconnect);
    stream.addEventListener("quote", handleQuote);
    stream.addEventListener("heartbeat", handleHeartbeat);
    stream.addEventListener("stream-status", handleStatus);
    stream.addEventListener("scope-invalidated", invalidate);
    stream.addEventListener("error", disconnect);
    return close;
  }, [subscriptionKey, paused, onDisconnect, onInvalidated]);

  return { state, quotes: batch.key === subscriptionKey ? batch.quotes : EMPTY_QUOTES } as const;
}

export function useLongbridgeRealtime<T extends RealtimeSource>(sources: T[]) {
  const feed = useContext(QuoteFeed);
  const status = useContext(QuoteState);
  if (!feed) throw new Error("行情只能在工作台中使用");
  const { quotes, retry } = feed;
  const active = sources.some(source => source.kind === "longbridge" && source.lifecycle !== "disconnected");
  const state = active ? status ?? "connecting" : "idle";
  const liveSources = useMemo(() => {
    if (!active || !quotes.size) return sources;
    const live = sources.map(source => {
      const prices = quotes.get(source.id);
      return source.lifecycle === "disconnected" || !prices ? source : applyLongbridgeRealtimeQuotes(source, prices);
    });
    return live.some((source, index) => source !== sources[index]) ? live : sources;
  }, [active, sources, quotes]);

  return useMemo(() => ({ active, liveSources, quotes, state, retry } as const),
    [active, liveSources, quotes, state, retry]);
}
