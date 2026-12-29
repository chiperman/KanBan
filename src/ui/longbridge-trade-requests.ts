"use client";

import { useEffect, useState } from "react";
import type {
  LongbridgeTradeDaySummary,
  LongbridgeTradeListFilter,
  LongbridgeTradeSide,
  LongbridgeTradeSync,
} from "@/domain/longbridge-trades";
import type {
  LongbridgeTradeDaysResult,
  LongbridgeTradeListResult,
} from "@/server/ports";
import {
  lockOnUnauthorizedResponse,
  OWNER_SESSION_EXPIRED_MESSAGE,
  readJsonResult,
} from "./owner-request-lock";

function tradeUrl(
  sourceId: string,
  view: "days" | "list",
  filter: Partial<LongbridgeTradeListFilter> & { refresh?: boolean },
) {
  const query = new URLSearchParams({ view });
  query.set("scope", filter.scope ?? "account");
  if (filter.fromDay) query.set("from", filter.fromDay);
  if (filter.toDay) query.set("to", filter.toDay);
  if (filter.symbol) query.set("symbol", filter.symbol);
  if (filter.side) query.set("side", filter.side);
  if (filter.search) query.set("search", filter.search);
  if (filter.limit) query.set("limit", String(filter.limit));
  if (filter.offset) query.set("offset", String(filter.offset));
  if (filter.refresh) query.set("refresh", "1");
  return `/api/asset-sources/${encodeURIComponent(sourceId)}/trades?${query}`;
}

async function readTradeResponse<T>(response: Response, fallback: string): Promise<T> {
  const result = await readJsonResult<T & { error?: string }>(response);
  if (lockOnUnauthorizedResponse(response)) throw new Error(OWNER_SESSION_EXPIRED_MESSAGE);
  if (!response.ok || result === null) throw new Error(result?.error ?? fallback);
  return result;
}

export async function requestLongbridgeTradeDays(
  sourceId: string,
  filter: { scope: "account" | "market"; symbol?: string; refresh?: boolean },
  signal?: AbortSignal,
): Promise<LongbridgeTradeDaysResult> {
  const response = await fetch(tradeUrl(sourceId, "days", filter), { cache: "no-store", signal });
  return readTradeResponse<LongbridgeTradeDaysResult>(
    response,
    "未能读取历史成交日期，余额走势仍可查看。",
  );
}

export async function requestLongbridgeTrades(
  sourceId: string,
  filter: LongbridgeTradeListFilter & { refresh?: boolean },
  signal?: AbortSignal,
): Promise<LongbridgeTradeListResult> {
  const response = await fetch(tradeUrl(sourceId, "list", filter), { cache: "no-store", signal });
  return readTradeResponse<LongbridgeTradeListResult>(response, "未能读取历史成交记录。");
}

export function useLongbridgeTradeDays(sourceId: string | null) {
  const [retry, setRetry] = useState(0);
  const [result, setResult] = useState<{
    sourceId: string;
    days: LongbridgeTradeDaySummary[];
    sync?: LongbridgeTradeSync;
    loading: boolean;
    error?: string;
  }>();

  useEffect(() => {
    if (!sourceId) return;
    const controller = new AbortController();
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(25_000)]);
    setResult(current => current?.sourceId === sourceId
      ? { ...current, loading: true, error: undefined }
      : { sourceId, days: [], loading: true });
    void requestLongbridgeTradeDays(sourceId, { scope: "account", refresh: retry > 0 }, signal).then((data) => {
      if (!controller.signal.aborted) {
        setResult({ sourceId, days: data.days, sync: data.sync, loading: false });
      }
    }, (error: unknown) => {
      if (controller.signal.aborted) return;
      const message = error instanceof Error && error.name === "TimeoutError"
        ? "历史成交读取超时，请重试。"
        : error instanceof Error ? error.message : "未能读取历史成交日期。";
      setResult(current => current?.sourceId === sourceId
        ? { ...current, loading: false, error: message }
        : { sourceId, days: [], loading: false, error: message });
    });
    return () => controller.abort();
  }, [sourceId, retry]);

  const current = result?.sourceId === sourceId ? result : undefined;
  return {
    days: current?.days ?? [],
    sync: current?.sync,
    loading: !sourceId || current?.loading === true,
    error: current?.error,
    retry() {
      setRetry(value => value + 1);
    },
  };
}

export type { LongbridgeTradeSide };
