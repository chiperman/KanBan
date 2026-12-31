"use client";

import { Popover, PopoverContent, PopoverTrigger } from "@ui-sdk/react/popover";
import { usePathname } from "next/navigation";
import { createContext, useContext, useEffect, useRef, useState } from "react";
import { longbridgeQuoteTime } from "@/domain/longbridge-realtime";
import { QuoteFeed, type LongbridgeRealtimeState, type PortfolioRealtime } from "./use-longbridge-realtime";
import { formatShanghaiDateTime, formatShanghaiShortDateTime } from "./shanghai-date-time";
import { useWorkbenchDisplayPreferences } from "./workbench-display-preferences";
import { VibeButton, VibeButtonSurface, VibeLink } from "./vibe/vibe-button";
import { VibeIcon } from "./vibe/vibe-icon";
import { VibeStatusTag } from "./vibe/vibe-data-instrument";
import { VibeNotice } from "./vibe/vibe-notice";

export const PortfolioRealtimeContext = createContext<PortfolioRealtime | null>(null);

const quoteStatus = {
  unknown: ["未知", "muted", "正在核对行情", "clock", "等待工作台确认订阅范围。"],
  idle: ["未连接", "muted", "暂无行情订阅", "clock", "请检查长桥来源和可订阅的持仓。"],
  disabled: ["未启用", "muted", "行情未启用", "plugin", "请检查长桥插件是否可用。"],
  forbidden: ["无权限", "warning", "行情权限不足", "lock", "有来源缺少行情权限，请核对只读授权。"],
  connecting: ["连接中", "muted", "正在连接", "refresh", "等待行情订阅确认。"],
  ready: ["已连接", "success", "行情正常", "check", "行情订阅已就绪。"],
  reconnecting: ["自动重连中", "warning", "自动重连中", "refresh", "暂用已有数据，无需操作。"],
  retrying: ["正在重试", "warning", "正在重试", "refresh", "等待订阅确认，无需重复点击。"],
  unavailable: ["已断线", "error", "行情已中断", "wifi-off", "仅重连行情，不会下单。"],
  "retry-failed": ["已断线", "error", "重试未成功", "wifi-off", "请检查网络后再试。仍在自动重连。"],
  "authentication-required": ["需验证", "error", "核对长桥授权", "lock", "请核对原账户和 CLI 登录状态，确认失效后再授权。"],
  "cli-unavailable": ["不可用", "error", "未找到长桥 CLI", "computer", "请在运行 KanBan 的机器上检查 CLI 安装。"],
} as const;

type State = keyof typeof quoteStatus;

export function QuoteTime({ time }: { time: number }) {
  const date = new Date(time);
  const full = formatShanghaiDateTime(date, "second");
  const today = formatShanghaiDateTime(new Date()).slice(0, 10);
  return <time dateTime={date.toISOString()} title={full + " 上海时间"}>
    {full.startsWith(today) ? full.slice(11) : formatShanghaiShortDateTime(date)}
  </time>;
}

function QuoteActions({ state, close }: { state: State; close?: () => void }) {
  const feed = useContext(QuoteFeed);
  if (!feed) return null;
  const retry = state === "unavailable" || state === "retry-failed";
  const check = state === "authentication-required" || state === "cli-unavailable";
  const plugin = state === "disabled";
  if (!retry && !check && !plugin && state !== "forbidden" && state !== "idle") return null;
  const affected = [...feed.statuses].filter(([, status]) => status.state === state);
  const href = plugin ? "/settings?view=plugins" : affected.length === 1
    ? `/asset-sources/${encodeURIComponent(affected[0][0])}?view=manage#source-connection-heading`
    : "/asset-sources";
  return <div className="quote-actions">
    {(retry || check) && <VibeButton variant="text" type="button" onClick={feed.retry}>
      <VibeIcon name="refresh" />重试连接
    </VibeButton>}
    {!retry && <VibeLink href={href} variant="text" onClick={close}>
      <VibeIcon name={plugin ? "plugin" : state === "idle" ? "database" : "lock"} />
      {plugin ? "检查插件" : state === "idle" ? "来源管理" : state === "cli-unavailable" ? "检查连接" : "核对授权"}
    </VibeLink>}
  </div>;
}

function QuotePanel({ state, close }: { state: State; close(): void }) {
  const feed = useContext(QuoteFeed);
  const { showSensitiveInfo } = useWorkbenchDisplayPreferences();
  const [, tone, title, icon, hint] = quoteStatus[state];
  const entries = feed?.scope?.entries ?? [];
  const stopped = entries.filter(([id, symbol]) => feed?.paused.get(id)?.has(symbol));
  const [sawInterruption, setSawInterruption] = useState(false);
  useEffect(() => {
    if (stopped.length) setSawInterruption(true);
  }, [stopped.length]);
  const affected = state === "ready" ? entries : stopped;
  let last = 0;
  let count = 0;
  for (const [id, symbol] of affected) {
    const price = feed?.quotes.get(id)?.get(symbol);
    const time = longbridgeQuoteTime(price?.quote.timestamp);
    if (time !== null) {
      if (!feed?.paused.get(id)?.has(symbol)) count++;
      last = Math.max(last, time);
    }
  }
  const attempt = Math.max(0, ...Array.from(feed?.statuses.values() ?? [], status => status.retryAttempt ?? 0));
  const waiting = state === "connecting" || state === "unknown";
  const heading = state !== "ready" ? title : count < entries.length ? "订阅已连接" : sawInterruption ? "行情已恢复" : title;
  return <>
    <div className="quote-copy" data-tone={tone} data-waiting={icon === "refresh" || undefined}>
      <strong aria-live="polite"><VibeIcon name={icon} still />{heading}</strong>
      {!waiting && affected.length > 0 && (state !== "ready" || last > 0) && <div className="quote-stamp">
        {state === "ready" ? "最近报价" : showSensitiveInfo ? affected.length + " 项停更" : "报价停更"}
        {last ? <QuoteTime time={last} /> : <span>暂无推送</span>}
      </div>}
      <p>{state === "reconnecting" && attempt > 0 && `第 ${attempt} 次重连，`}
        {state === "ready" && stopped.length ? (showSensitiveInfo ? `${stopped.length} 项等待报价确认。` : "等待报价确认。")
          : state === "ready" && !count ? "订阅已就绪，等待首次报价。"
          : state === "ready" && showSensitiveInfo ? `已收到 ${count} / ${entries.length} 项报价。` : hint}</p>
    </div>
    <QuoteActions state={state} close={close} />
  </>;
}

export function LongbridgeRealtimeStatus({ state }: { state: LongbridgeRealtimeState | null }) {
  const [open, setOpen] = useState(false);
  const pathname = usePathname();
  const panel = useRef<HTMLDivElement>(null);
  const [label, tone] = quoteStatus[state ?? "unknown"];
  useEffect(() => setOpen(false), [pathname]);
  useEffect(() => {
    if (open && document.activeElement === document.body) panel.current?.focus({ preventScroll: true });
  }, [state, open]);
  return (
    <Popover open={open} onOpenChange={setOpen} modal={false}>
      <PopoverTrigger render={
        <VibeButtonSurface aria-label={`长桥实时行情 · ${label}`} className="quote-trigger" variant="text" size="compact" type="button">
          <VibeStatusTag aria-atomic="true" className="longbridge-realtime-status" role="status" tone={tone}>
            <span>长桥<span className="quote-qualifier">实时行情</span> · {label}</span>
          </VibeStatusTag>
          <VibeIcon name="chevron" still />
        </VibeButtonSurface>
      } />
      <PopoverContent ref={panel} aria-label="长桥行情详情" className="workbench-tools-panel quote-panel"
        align="end" side="bottom" sideOffset={8} collisionPadding={12} keepMounted>
        {open && <QuotePanel state={state ?? "unknown"} close={() => setOpen(false)} />}
      </PopoverContent>
    </Popover>
  );
}

export function LongbridgeRealtimeNotice({ state }: { state: LongbridgeRealtimeState }) {
  if (state === "idle" || state === "disabled" || state === "connecting" || state === "ready") return null;
  const [, tone, title, , hint] = quoteStatus[state];
  return <VibeNotice actions={<QuoteActions state={state} />} role="status"
    tone={tone === "error" ? "error" : "warning"}>{title}。{hint}</VibeNotice>;
}
