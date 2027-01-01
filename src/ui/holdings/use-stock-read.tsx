import { useEffect, useState } from "react";
import type { DayContribution, StockHistory } from "@/shared/tzzb-assets";
import { lockOnUnauthorizedResponse } from "../owner-request-lock";
import { VibeButton } from "../vibe/vibe-button";

export type RequestKey = { accountKey: string; revision: string };
type Result = { history?: StockHistory | null; detail?: DayContribution[]; issue?: string };

export function useStockRead({ accountKey, revision }: RequestKey, day?: string) {
  const [attempt, retry] = useState(0);
  const [result, setResult] = useState<{ id: string; body: Result }>();
  const id = [accountKey, revision, day, attempt].join("/");
  useEffect(() => {
    const controller = new AbortController();
    async function read() {
      let body: Result;
      try {
        const response = await fetch("/api/asset-sources/tzzb", {
          method: "POST", cache: "no-store", redirect: "error",
          headers: { "x-kanban-tzzb": "history", "x-kanban-revision": revision, "Content-Type": "application/json" },
          signal: AbortSignal.any([controller.signal, AbortSignal.timeout(day ? 65000 : 15000)]),
          body: JSON.stringify({ key: accountKey, day }),
        });
        if (controller.signal.aborted || lockOnUnauthorizedResponse(response)) return;
        body = await response.json();
        if (!response.ok && !body.issue) throw new Error();
      } catch { body = { issue: "unavailable" }; }
      if (!controller.signal.aborted) setResult({ id, body });
    }
    void read();
    return () => controller.abort();
  }, [id, accountKey, revision, day]);
  const body = result?.id === id ? result.body : undefined;
  const message = !body ? "读取中…" : body.issue === "denied" ? "来源未确认只读权限，请到账户设置核对授权。" :
    body.issue === "inactive" ? "当前连接不可用，请在账户设置检查授权或稍后再试。" :
    body.issue ? day ? "未能读取或识别当日贡献，请检查连接。" : "未能读取账户历史，请重试或刷新页面。" : null;
  return { body, feedback: message && <div className="slim-actions" role="status"><small>{message}</small>
    {body && <VibeButton variant="text" size="compact" onClick={() => retry(n => n + 1)}>重试</VibeButton>}</div> };
}
