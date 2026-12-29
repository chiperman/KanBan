import { useEffect, useState } from "react";
import type { WorkbenchSource } from "@/domain/asset-sources";
import type { SourceTrendEntry } from "@/domain/daily-trend-observations";
import { lockOnUnauthorizedResponse } from "../owner-request-lock";

type History = { history: SourceTrendEntry[] } | { error: string };
const empty: History = { history: [] };

export function useAccountHistory(id: string | null, snapshot: WorkbenchSource[]) {
  const [retry, setRetry] = useState(0);
  const [result, setResult] = useState<{ id: string; snapshot: WorkbenchSource[]; data: History }>();
  useEffect(() => {
    if (!id) return;
    const controller = new AbortController();
    async function read(sourceId: string) {
      let data: History;
      try {
        const response = await fetch("/api/asset-sources/" + encodeURIComponent(sourceId) + "/history", {
          cache: "no-store", signal: AbortSignal.any([controller.signal, AbortSignal.timeout(15_000)]),
        });
        if (controller.signal.aborted || lockOnUnauthorizedResponse(response)) return;
        if (response.status === 404) data = { error: "该账户已不在当前列表中，请返回资产页刷新。" };
        else {
          if (!response.ok) throw new Error();
          const body = await response.json();
          if (!Array.isArray(body?.history)) throw new Error();
          data = { history: body.history };
        }
      } catch {
        data = { error: "未能读取余额走势，当前持仓仍可查看。" };
      }
      if (!controller.signal.aborted) setResult({ id: sourceId, snapshot, data });
    }
    void read(id);
    return () => controller.abort();
  }, [id, snapshot, retry]);
  const data = !id ? empty : result?.id === id && result.snapshot === snapshot ? result.data : null;
  return {
    data,
    retry() {
      setResult(undefined);
      setRetry(value => value + 1);
    },
  };
}
