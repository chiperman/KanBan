"use client";

import { createContext, useContext } from "react";
import type { LongbridgeRealtimeState, PortfolioRealtime } from "@/ui/use-longbridge-realtime";
import { VibeButton, VibeLink } from "@/ui/vibe/vibe-button";
import { VibeStatusTag } from "@/ui/vibe/vibe-data-instrument";
import { VibeNotice } from "@/ui/vibe/vibe-notice";

// 连接状态由状态标记、通知和持仓详情订阅，页面数据只随实际报价变化。
export const PortfolioRealtimeContext = createContext<PortfolioRealtime | null>(null);

export function PortfolioRealtimeNotice() {
  const realtime = useContext(PortfolioRealtimeContext);
  if (!realtime?.active) return null;
  const source = realtime.liveSources.find(row => row.kind === "longbridge" && row.lifecycle !== "disconnected");
  return <LongbridgeRealtimeNotice state={realtime.state} retry={realtime.retry} sourceId={source?.id} />;
}

const quoteStatus = {
  unknown: ["未知", "muted"],
  idle: ["未连接", "muted"],
  disabled: ["未启用", "muted"],
  forbidden: ["无权限", "warning"],
  connecting: ["连接中", "muted"],
  ready: ["已连接", "success"],
  reconnecting: ["重连中", "warning"],
  "authentication-required": ["需登录", "error"],
  "cli-unavailable": ["不可用", "error"],
  unavailable: ["不可用", "error"],
} as const;

export function LongbridgeRealtimeStatus({ state }: { state: LongbridgeRealtimeState | null }) {
  const [label, tone] = quoteStatus[state ?? "unknown"];
  return (
    <VibeStatusTag
      aria-atomic="true"
      className="longbridge-realtime-status"
      role="status"
      tone={tone}
    >
      长桥实时行情 · {label}
    </VibeStatusTag>
  );
}

export function LongbridgeRealtimeNotice({ state, retry, sourceId }: {
  state: LongbridgeRealtimeState;
  retry: () => void;
  sourceId?: string;
}) {
  if (state === "idle" || state === "disabled" || state === "connecting" || state === "ready") return null;
  const message = state === "forbidden"
    ? "长桥账户缺少实时行情权限，请核对行情授权。未获授权的持仓保留已有数据。"
    : state === "authentication-required"
    ? <>长桥实时行情需要 CLI 登录。在此电脑运行 <code>longbridge auth login</code> 后重试。当前保留已有数据。</>
    : state === "cli-unavailable"
      ? "未找到 Longbridge CLI。安装并完成连接配置后重试，当前保留已有数据。"
      : state === "reconnecting"
        ? "实时行情中断，正在重连。当前显示已有数据。"
        : "长桥实时行情不可用，当前显示最近一次完整数据。";
  return (
    <VibeNotice
      actions={<>
        <VibeButton onClick={retry} type="button" variant="outline">重试连接</VibeButton>
        <VibeLink href={sourceId
          ? `/asset-sources/${encodeURIComponent(sourceId)}?view=manage#source-connection-heading`
          : "/assets?picker=open"} variant="text">行情连接设置</VibeLink>
      </>}
      className="assets-holdings__realtime-notice"
      role={state === "reconnecting" ? "status" : "alert"}
      tone={state === "reconnecting" || state === "forbidden" ? "warning" : "error"}
    >
      {message}
    </VibeNotice>
  );
}
