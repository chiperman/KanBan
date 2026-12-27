import { startTransition, useEffect, useState } from "react";
import { preload } from "react-dom";
import type { PortfolioData, RelatedViews } from "@/server/portfolio";
import { useAssetRefreshLifecycle } from "./asset-refresh-provider";
import { preloadWorkspaces } from "./portfolio-views";
import { lockOnUnauthorizedResponse } from "./owner-request-lock";

const PERFORMANCE_URL = "/api/portfolio?view=performance";
const REVALIDATE_AFTER_HIDDEN_MS = 60_000;

type Snapshot = {
  initial: PortfolioData;
  data: PortfolioData;
  error?: "preload" | "refresh";
};

// 总览先补账本分析所需的数据。日历余额、较早的快照不阻塞第一次切到收益。
function relatedUrls({ overview, performance }: PortfolioData) {
  if (overview) {
    const details = new URLSearchParams({ view: "details" });
    if (overview.snapshots.since) details.set("before", overview.snapshots.since);
    return [PERFORMANCE_URL, "/api/portfolio?" + details];
  }
  if (!performance) return ["/api/portfolio?view=both"];
  return [performance.snapshots ? "/api/portfolio?view=overview" : "/api/portfolio?view=overview&calendar=1"];
}

function completePortfolio(initial: PortfolioData, result: RelatedViews): PortfolioData {
  let overview = initial.overview ?? result.overview;
  let performance = initial.performance ?? result.performance;
  if (!overview || !performance) throw new Error();
  // 已可切换到收益。下一批明细沿用原账本引用，不重建分析索引。
  if (initial.overview && !initial.performance) return { ...initial, performance };
  const { snapshots } = overview;
  if (snapshots.since) {
    if (!result.earlier) throw new Error();
    overview = { ...overview, snapshots: {
      ledgers: snapshots.ledgers, rows: [...result.earlier, ...snapshots.rows], since: undefined,
    } };
  }
  if (!performance.snapshots) {
    if (!result.calendar) throw new Error();
    performance = { ...performance, snapshots: result.calendar };
  }
  return { ...initial, overview, performance };
}

function refreshQuery() {
  const current = new URLSearchParams(window.location.search);
  const query = new URLSearchParams({ view: "refresh" });
  // 保留服务端核对记录所需的参数，不转发搜索词、返回路径等页面状态。
  if (window.location.pathname === "/performance") {
    for (const key of ["book", "voidCheck", "recordDay", "recordSource"]) {
      const value = current.get(key);
      if (value) query.set(key, value);
    }
  }
  return query;
}

// 由已鉴权的总览入口提前发出提示。挂载后仍从同一地址读取并核对版本。
export function preloadPerformance() {
  if (typeof window === "undefined") {
    preload(PERFORMANCE_URL, { as: "fetch", crossOrigin: "anonymous", fetchPriority: "low" });
  }
}

// 工作台是本页数据的唯一所有者。预取只补齐缺失视图，写入或采集后原子替换整份快照。
export function usePortfolioData(initial: PortfolioData) {
  const { bindReload, reload } = useAssetRefreshLifecycle();
  const [snapshot, setSnapshot] = useState<Snapshot>({ initial, data: initial });
  useEffect(() => {
    let pending: AbortController | undefined;
    let data = initial;
    let refreshingSince: number | undefined;
    const lifetime = new AbortController();
    const scriptsQueued = preloadWorkspaces(!initial.overview && !initial.performance, lifetime.signal);

    async function load(refresh: boolean) {
      pending?.abort();
      const controller = new AbortController();
      pending = controller;
      refreshingSince = refresh ? Date.now() : undefined;
      const urls = refresh ? ["/api/portfolio?" + refreshQuery()] : relatedUrls(initial);
      try {
        for (const url of urls) {
          // 收益和主动刷新立即读取，只有总览的第二批明细让切换所需的脚本先排队。
          if (!refresh && initial.overview && url !== PERFORMANCE_URL) {
            await scriptsQueued;
            if (controller.signal.aborted) return;
          }
          const response = await fetch(url, {
            cache: "no-store",
            priority: url === PERFORMANCE_URL || refresh ? "auto" : "low",
            signal: AbortSignal.any([controller.signal, AbortSignal.timeout(15_000)]),
          });
          if (controller.signal.aborted || lockOnUnauthorizedResponse(response)) return;
          if (!response.ok) throw new Error();
          const result: PortfolioData | RelatedViews = await response.json();
          if (controller.signal.aborted) return;
          if (!refresh && result.revision !== initial.revision) {
            void load(true);
            return;
          }
          if (refresh !== ("sources" in result)) throw new Error();
          const next = "sources" in result ? result : completePortfolio(data, result);
          if (!next.overview || !next.performance) throw new Error();
          data = next;
          if (refresh || url === PERFORMANCE_URL) setSnapshot({ initial, data });
          else startTransition(() => setSnapshot({ initial, data: next }));
        }
      } catch {
        if (!controller.signal.aborted) setSnapshot({ initial, data, error: refresh ? "refresh" : "preload" });
      } finally {
        if (pending === controller) refreshingSince = undefined;
      }
    }
    const unbind = bindReload(options => {
      // 跨日恢复时 pageshow、focus 和 visibilitychange 可能先后抵达。
      if (options && refreshingSince !== undefined && refreshingSince >= options.since) return;
      void load(true);
    });
    let hiddenAt: number | undefined;
    function foreground() {
      if (document.visibilityState !== "visible") hiddenAt = Date.now();
      else {
        // 长时间离开后核对后台采集和其他设备的写入，不在三个页签之间重复读取。
        if (hiddenAt !== undefined && Date.now() - hiddenAt >= REVALIDATE_AFTER_HIDDEN_MS) reload({ since: hiddenAt });
        hiddenAt = undefined;
      }
    }
    document.addEventListener("visibilitychange", foreground, { signal: lifetime.signal });
    // 总览文档已开始预载收益。挂载后直接消费响应，避免排在图表的布局和首次点击之后。
    void load(false);
    return () => {
      lifetime.abort();
      unbind();
      pending?.abort();
    };
  }, [initial, bindReload, reload]);
  const result = snapshot.initial === initial ? snapshot : { data: initial, error: undefined };
  return { data: result.data, error: result.error, reload: () => reload() };
}
