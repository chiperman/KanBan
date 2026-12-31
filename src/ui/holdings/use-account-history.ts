import { useEffect, useState } from "react";
import type { WorkbenchSource } from "@/domain/asset-sources";
import type { SourceHistoryResult } from "@/server/ports/source-details";
import { lockOnUnauthorizedResponse } from "../owner-request-lock";

type History = { id: string; data?: SourceHistoryResult; error?: string };

export function useAccountHistory(id: string, snapshot: WorkbenchSource[], manual: boolean) {
  const [retry, setRetry] = useState(0);
  const [result, setResult] = useState<History>();
  useEffect(() => {
    const controller = new AbortController();
    async function read(sourceId: string) {
      let result: History;
      try {
        const response = await fetch("/api/asset-sources/" + encodeURIComponent(sourceId) + "/history", {
          cache: "no-store", signal: AbortSignal.any([controller.signal, AbortSignal.timeout(15_000)]),
        });
        if (controller.signal.aborted || lockOnUnauthorizedResponse(response)) return;
        if (response.status === 404) result = { id: sourceId, error: "该来源已不在当前列表中，请返回资产页刷新。" };
        else {
          if (!response.ok) throw new Error();
          const body = await response.json();
          if (!Array.isArray(body?.history) || !Array.isArray(body.funding)) throw new Error();
          result = { id: sourceId, data: body };
        }
      } catch {
        if (controller.signal.aborted) return;
        setResult(previous => previous?.id === sourceId && previous.data
          ? { ...previous, error: "未能更新余额走势，仍显示上次读取的记录。" }
          : { id: sourceId, error: manual ? "未能读取账户历史，仍可查看已知的余额记录。" :
            "未能读取余额走势，当前持仓仍可查看。" });
        return;
      }
      if (!controller.signal.aborted) setResult(result);
    }
    void read(id);
    return () => controller.abort();
  }, [id, snapshot, manual, retry]);
  // 组合快照更新时后台重读同一账户的历史。已有走势继续显示。
  const current = result?.id === id ? result : undefined;
  return {
    data: current?.data,
    error: current?.error,
    retry() {
      setResult(previous => previous && { ...previous, error: undefined });
      setRetry(value => value + 1);
    },
  };
}
