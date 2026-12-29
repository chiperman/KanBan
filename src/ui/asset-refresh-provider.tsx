"use client";

import { useRouter } from "next/navigation";
import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";

import type { AssetRefreshIntent, AssetRefreshReport } from "@/server/ports";
import { isRefreshableAssetSource } from "@/domain/asset-sources";
import { OWNER_LOCK_EVENT } from "@/shared/session-policy";
import { lockOnUnauthorizedResponse, OWNER_SESSION_EXPIRED_MESSAGE, readJsonResult } from "@/ui/owner-request-lock";
import {
  AssetRefreshCoordinator,
  type AssetRefreshRegistration as CoordinatorRegistration,
  type AssetRefreshStatus,
  type RefreshableAssetSource,
} from "@/ui/asset-refresh-coordinator";

export interface AssetRefreshRegistration {
  attemptedAt: string | null;
  inProgressAt?: string | null;
  sources: (RefreshableAssetSource & { holdings?: string[] })[];
}

// 自动核对只要求数据读取晚于指定时点。保存、采集和主动重试始终重新读取。
type Reload = (options?: { since: number }) => void;
type PortfolioReader = { reload: Reload; invalidate(): void };

// 工作台只注册页面和重读函数，单个来源的刷新进度不应重新渲染整页。
interface AssetRefreshLifecycle {
  register(registration: AssetRefreshRegistration): void;
  bindReload(handler: PortfolioReader): () => void;
  reload: Reload;
}

const AssetRefreshLifecycleContext = createContext<AssetRefreshLifecycle | null>(null);

interface AssetRefreshValue {
  canRefresh: boolean;
  globalStatus: AssetRefreshStatus;
  failedSources: RefreshableAssetSource[];
  clear(): void;
  dataChanged(): void;
  request(intent: AssetRefreshIntent): Promise<void>;
  sourceStatus(sourceId: string): AssetRefreshStatus;
}

const AssetRefreshContext = createContext<AssetRefreshValue | null>(null);

function currentBrowserState(): Pick<
  CoordinatorRegistration,
  "visible" | "focused"
> {
  return {
    visible: document.visibilityState === "visible",
    focused: document.hasFocus(),
  };
}

async function requestAssetRefresh(
  intent: AssetRefreshIntent,
): Promise<AssetRefreshReport> {
  const response = await fetch("/api/asset-sources/refresh", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ mode: "all", intent }),
  });
  const result = await readJsonResult<AssetRefreshReport & { error?: string }>(response);
  if (lockOnUnauthorizedResponse(response)) throw new Error(OWNER_SESSION_EXPIRED_MESSAGE);
  if (!response.ok || result === null) {
    throw new Error(result?.error ?? "资产刷新失败");
  }
  return result;
}

async function readAssetRefreshState() {
  // 挂起的状态读取会阻断恢复核对；超时后由协调器按既有节奏重排。
  const response = await fetch("/api/asset-sources/refresh", {
    cache: "no-store",
    signal: AbortSignal.timeout(15_000),
  });
  if (lockOnUnauthorizedResponse(response)) throw new Error(OWNER_SESSION_EXPIRED_MESSAGE);
  if (!response.ok) throw new Error("读取资产刷新状态失败");
  return await response.json() as { attemptedAt: string | null; inProgressAt: string | null };
}

export function AssetRefreshProvider({ children }: { children: ReactNode }) {
  const router = useRouter();
  const routerRef = useRef(router);
  routerRef.current = router;
  const mounted = useRef(false);
  const pageReader = useRef<PortfolioReader | null>(null);
  const bindReload = useCallback((handler: PortfolioReader) => {
    pageReader.current = handler;
    return () => {
      if (pageReader.current === handler) pageReader.current = null;
    };
  }, []);
  const reload = useCallback<Reload>(options => {
    if (!mounted.current) return;
    if (pageReader.current) pageReader.current.reload(options);
    else routerRef.current.refresh();
  }, []);
  // 其他标签页只收到失效通知，各自用自己的有效会话重新读取。
  const updates = useRef<BroadcastChannel | null>(null);
  useEffect(() => {
    if (typeof BroadcastChannel === "undefined") return;
    const channel = new BroadcastChannel("pad:portfolio");
    updates.current = channel;
    channel.onmessage = event => {
      if (event.data === "changed") pageReader.current?.invalidate();
    };
    return () => {
      updates.current = null;
      channel.close();
    };
  }, []);
  const dataChanged = useCallback(() => {
    updates.current?.postMessage("changed");
    reload();
  }, [reload]);
  const registeredRef = useRef(false);
  const [revision, render] = useState(0);
  const coordinatorRef = useRef<AssetRefreshCoordinator | null>(null);
  if (coordinatorRef.current === null) {
    coordinatorRef.current = new AssetRefreshCoordinator({
      now: () => new Date(),
      request: requestAssetRefresh,
      readState: readAssetRefreshState,
      schedule: (callback, delayMs) => window.setTimeout(callback, delayMs),
      cancel: (handle) => window.clearTimeout(handle as number),
      onReport: dataChanged,
      onRecovered: reload,
    });
  }
  const coordinator = coordinatorRef.current;
  const clear = useCallback(() => {
    registeredRef.current = false;
    coordinator.clear();
  }, [coordinator]);

  useEffect(() => coordinator.subscribe(() => render((value) => value + 1)), [coordinator]);

  useEffect(() => {
    mounted.current = true;
    const update = () => coordinator.setBrowserState(currentBrowserState());
    const foreground = () => {
      void coordinator.reconsiderForeground(currentBrowserState());
    };
    update();
    document.addEventListener("visibilitychange", foreground);
    window.addEventListener("focus", foreground);
    window.addEventListener("blur", update);
    window.addEventListener(OWNER_LOCK_EVENT, clear);
    return () => {
      mounted.current = false;
      document.removeEventListener("visibilitychange", foreground);
      window.removeEventListener("focus", foreground);
      window.removeEventListener("blur", update);
      window.removeEventListener(OWNER_LOCK_EVENT, clear);
      // Strict Mode 会在同一轮重新挂载 effect，保留首屏在途请求。锁定与退出仍同步 clear。
      queueMicrotask(() => {
        if (!mounted.current) clear();
      });
    };
  }, [clear, coordinator]);

  useEffect(() => {
    if (coordinator.feedback !== "manual" || coordinator.state !== "success") return;
    const timer = window.setTimeout(() => coordinator.dismissFeedback(), 2_400);
    return () => window.clearTimeout(timer);
  }, [coordinator, coordinator.feedback, coordinator.state]);

  const register = useCallback((registration: AssetRefreshRegistration) => {
    const pageEntry = !registeredRef.current;
    registeredRef.current = true;
    void coordinator.register({
      ...registration,
      ...currentBrowserState(),
      pageEntry,
    });
  }, [coordinator]);
  const request = useCallback(
    (intent: AssetRefreshIntent) => coordinator.request(intent),
    [coordinator],
  );
  const sourceStatus = useCallback(
    (sourceId: string) => coordinator.sourceStatus(sourceId),
    [coordinator],
  );

  const lifecycle = useMemo(() => ({ register, bindReload, reload }), [register, bindReload, reload]);
  const value = useMemo<AssetRefreshValue>(() => ({
    canRefresh: coordinator.canRefresh,
    clear,
    globalStatus: coordinator.globalStatus(),
    failedSources: coordinator.failedSources(),
    dataChanged,
    request,
    sourceStatus,
  }), [
    clear,
    coordinator,
    dataChanged,
    request,
    revision,
    sourceStatus,
  ]);

  return (
    <AssetRefreshLifecycleContext value={lifecycle}>
      <AssetRefreshContext value={value}>{children}</AssetRefreshContext>
    </AssetRefreshLifecycleContext>
  );
}

export function useAssetRefreshLifecycle() {
  const value = useContext(AssetRefreshLifecycleContext);
  if (value === null) throw new Error("AssetRefreshProvider 尚未挂载");
  return value;
}

export function useAssetRefresh(): AssetRefreshValue {
  const value = useContext(AssetRefreshContext);
  if (value === null) throw new Error("AssetRefreshProvider 尚未挂载");
  return value;
}

/** 首屏直接使用服务端来源列表决定入口是否显示，运行状态仍由共享协调器维护。 */
export function AssetRefreshAvailabilityProvider({
  children,
  sources,
}: {
  children: ReactNode;
  sources?: RefreshableAssetSource[];
}) {
  const refresh = useAssetRefresh();
  const value = useMemo(() => sources === undefined ? refresh : ({
    ...refresh,
    canRefresh: sources.some(isRefreshableAssetSource),
  }), [refresh, sources]);

  return (
    <AssetRefreshContext.Provider value={value}>
      {children}
    </AssetRefreshContext.Provider>
  );
}

export function AssetRefreshReset() {
  const { clear } = useAssetRefresh();
  useEffect(() => clear(), [clear]);
  return null;
}
