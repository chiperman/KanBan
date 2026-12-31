"use client";

import { createContext, useContext, useEffect, useEffectEvent, useMemo, useRef, useState } from "react";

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
  | "retrying"
  | "retry-failed"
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
type SourceStatus = {
  state: "connecting" | "ready" | "reconnecting" | "authentication-required" | "cli-unavailable";
  retryAttempt?: number;
};
export const QuoteFeed = createContext<{
  quotes: SourceQuotes;
  scope: QuoteScope | null;
  paused: ReadonlyMap<string, ReadonlySet<string>>;
  statuses: ReadonlyMap<string, SourceStatus>;
  retry(): void;
} | null>(null);

export function useQuoteStream(
  subscriptionKey: string,
  paused: boolean,
  manual: boolean,
  onDisconnect: () => void,
  onInvalidated: () => void,
) {
  const isManualRetry = useEffectEvent(() => manual);
  const [unconfirmed, setUnconfirmed] = useState(new Set<string>());
  const [reported, setReported] = useState(new Map<string, SourceStatus>());
  const [batch, setBatch] = useState<QuoteBatch>(() => ({ key: "", quotes: new Map() }));
  const latest = useRef({ key: "", quotes: new Map<string, Map<string, ReceivedQuote>>(), dirty: false, publishedAt: -Infinity });
  const statuses = useMemo(() => {
    const result = new Map<string, SourceStatus>();
    if (!subscriptionKey || paused) return result;
    const { entries }: QuoteScope = JSON.parse(subscriptionKey);
    for (const [id] of entries) {
      result.set(id, (batch.key === subscriptionKey && reported.get(id)) || { state: "connecting" });
    }
    return result;
  }, [subscriptionKey, paused, batch.key, reported]);
  const states = [...statuses.values()].map(status => status.state);
  const state = !states.length ? "idle" : states.includes("authentication-required") ? "authentication-required"
    : states.includes("cli-unavailable") ? "cli-unavailable"
    : states.includes("reconnecting") ? "reconnecting"
    : states.includes("connecting") ? "connecting" : "ready";

  useEffect(() => {
    if (latest.current.key !== subscriptionKey) {
      setUnconfirmed(new Set());
      latest.current = { key: subscriptionKey, quotes: new Map(), dirty: false, publishedAt: -Infinity };
      setBatch({ key: subscriptionKey, quotes: new Map() });
    }
    setReported(new Map());
    if (!subscriptionKey) return;
    const { entries, revision }: QuoteScope = JSON.parse(subscriptionKey);
    if (paused) {
      setUnconfirmed(new Set(entries.map(entry => entry[2])));
      return;
    }
    const symbols = new Map<string, Map<string, string>>();
    for (const [sourceId, symbol, selector] of entries) {
      const held = symbols.get(sourceId) ?? new Map<string, string>();
      held.set(symbol, selector);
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

    const handleQuote = (event: Event) => {
      try {
        const { sourceId, quote: raw, replay } = JSON.parse((event as MessageEvent<string>).data);
        const incoming = parseLongbridgeRealtimeQuote(raw);
        if (!incoming) return;
        const selector = symbols.get(sourceId)?.get(incoming.symbol);
        if (!selector) return;
        const prices = pending.quotes.get(sourceId) ?? new Map<string, ReceivedQuote>();
        const previous = prices.get(incoming.symbol)?.quote;
        const quote = mergeLongbridgeQuote(previous, incoming, "push");
        if (!quote) return;
        lastMessageAt = Date.now();
        // 同一时刻的有效快照也可确认休市报价，旧缓存本身不能确认本轮订阅。
        if (!replay) setUnconfirmed(previous => {
          if (!previous.has(selector)) return previous;
          const next = new Set(previous);
          next.delete(selector);
          return next;
        });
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
    const handleStatus = (event: Event) => {
      try {
        const { sourceId, state, code, retryAttempt } = JSON.parse((event as MessageEvent<string>).data);
        if (!symbols.has(sourceId)) return;
        lastMessageAt = Date.now();
        let status: SourceStatus;
        if (state === "connecting" || state === "ready") status = { state };
        else if (code === "authentication-required" || code === "cli-unavailable") {
          if (code === "authentication-required") {
            pending.quotes.delete(sourceId);
            snapshot();
          }
          status = { state: code };
        } else if (code === "unavailable" && Number.isSafeInteger(retryAttempt) && retryAttempt > 0) {
          status = { state: "reconnecting", retryAttempt };
        } else {
          // 插件已结束订阅，只有重新打开 SSE 才能恢复。
          disconnect();
          return;
        }
        if (status.state !== "ready" && status.state !== "connecting") {
          const selectors = symbols.get(sourceId)!;
          setUnconfirmed(previous => new Set([...previous, ...selectors.values()]));
        }
        setReported(previous => new Map(previous).set(sourceId, status));
      } catch {
        disconnect();
      }
    };
    const params = new URLSearchParams({ scope: entries.map(entry => entry[2]).join("."), revision });
    if (isManualRetry()) params.set("retry", "1");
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
      document.removeEventListener("visibilitychange", visibilityChanged);
      window.removeEventListener("offline", disconnect);
      cancel();
      window.clearInterval(watchdog);
    }
    function disconnect() {
      if (closed) return;
      close();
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

  return { state, statuses, unconfirmed, quotes: batch.key === subscriptionKey ? batch.quotes : EMPTY_QUOTES } as const;
}

export const PausedQuotes = createContext<ReadonlyMap<string, ReadonlySet<string>>>(new Map());

export function usePausedQuotes() {
  return useContext(PausedQuotes);
}

export function useLongbridgeRealtime<T extends RealtimeSource>(sources: T[]) {
  const feed = useContext(QuoteFeed);
  const status = useContext(QuoteState);
  if (!feed) throw new Error("行情只能在工作台中使用");
  const { quotes } = feed;
  const active = sources.some(source => source.kind === "longbridge" && source.lifecycle !== "disconnected");
  const sourceState = useMemo(() => (id: string): LongbridgeRealtimeState => {
    const own = feed.statuses.get(id)?.state;
    if (own && own !== "reconnecting" && own !== "connecting") return own;
    if (!own && feed.scope?.state === "forbidden" && !feed.scope.entries.some(([sourceId]) => sourceId === id)) return "forbidden";
    if (status === "retrying" || status === "retry-failed" || status === "unavailable") return status;
    return own ?? status ?? "connecting";
  }, [feed, status]);
  const liveSources = useMemo(() => {
    if (!active || !quotes.size) return sources;
    const live = sources.map(source => {
      const prices = quotes.get(source.id);
      return source.lifecycle === "disconnected" || !prices ? source : applyLongbridgeRealtimeQuotes(source, prices);
    });
    return live.some((source, index) => source !== sources[index]) ? live : sources;
  }, [active, sources, quotes]);

  return useMemo(() => ({ liveSources, quotes, sourceState } as const),
    [liveSources, quotes, sourceState]);
}
