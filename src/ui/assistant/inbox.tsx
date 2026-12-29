"use client";

import { useEffect, useState } from "react";
import { ASSISTANT_INBOX_CHANGED, type InboxState } from "@/shared/assistant-profile";
import { formatShanghaiDateTime } from "../shanghai-date-time";
import { VibeButton, VibeLink } from "../vibe/vibe-button";
import { VibeIcon } from "../vibe/vibe-icon";
import { VibeNotice } from "../vibe/vibe-notice";
import { assistantRequest, requestError } from "./request";

export function InboxButton({
  count,
  active,
  onClick,
  disabled,
  labeled,
}: {
  labeled?: boolean;
  count: number;
  active: boolean;
  disabled: boolean;
  onClick(): void;
}) {
  return (
    <VibeButton
      type="button"
      size="compact"
      variant="text"
      shape={labeled ? "default" : "square"}
      aria-pressed={active}
      aria-label="报告与提醒"
      title={count ? "报告与提醒 · " + count + " 条未读" : "报告与提醒"}
      onClick={onClick}
      disabled={disabled}
    >
      <VibeIcon name="bell" still />
      {labeled
        ? "报告与提醒" + (count ? " · " + count : "")
        : count > 0 && <span className="assistant-dot" aria-hidden="true" />}
    </VibeButton>
  );
}

export function Inbox({
  ask,
  settingsHref,
  close,
}: {
  ask?: (question: string) => void;
  settingsHref: string;
  close(): void;
}) {
  const [status, setStatus] = useState<InboxState>();
  const [failure, setFailure] = useState("");
  const [busy, setBusy] = useState(false);
  const [attempt, retry] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    setFailure("");
    setBusy(true);
    assistantRequest<InboxState>("inbox", "POST", { action: "check", list: true }, controller.signal)
      .then((value) => {
        if (!controller.signal.aborted) setStatus(value);
      })
      .catch((error) => {
        if (!controller.signal.aborted) setFailure(requestError(error));
      })
      .finally(() => {
        if (!controller.signal.aborted) setBusy(false);
      });
    return () => controller.abort();
  }, [attempt]);
  async function mark() {
    if (busy) return;
    setBusy(true);
    try {
      const state = await assistantRequest<InboxState>("inbox", "POST", {
        action: "seen",
        ids: status?.items?.filter((row) => !row.seen).map((row) => row.id),
      });
      setStatus(state);
      setFailure("");
      window.dispatchEvent(new Event(ASSISTANT_INBOX_CHANGED));
    } catch (error) {
      setFailure(requestError(error));
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="assistant-messages assistant-inbox" aria-label="报告与提醒">
      <div className="assistant-row">
        <h2>报告与提醒</h2>
        <VibeButton type="button" variant="text" size="compact" onClick={close}>
          返回对话
        </VibeButton>
      </div>
      <div className="assistant-row">
        <VibeLink href={settingsHref + "#assistant-profile"} variant="text" size="compact">
          设置提醒
          <VibeIcon name="arrow-up-right" still />
        </VibeLink>
        <div className="assistant-actions">
          {!!status?.unread && (
            <VibeButton type="button" variant="text" size="compact" disabled={busy} onClick={() => void mark()}>
              全部已读
            </VibeButton>
          )}
          <VibeButton type="button" variant="text" size="compact" disabled={busy} onClick={() => retry((n) => n + 1)}>
            重新检查
          </VibeButton>
        </div>
      </div>
      {failure && (
        <VibeNotice tone="error" role="alert">
          {failure}
        </VibeNotice>
      )}
      {busy && !status && <span role="status">正在核对本地账本…</span>}
      {status && !status.items?.length && (
        <p className="assistant-hint">
          {status.enabled
            ? "暂时没有报告或提醒。只有数据完整并达到提醒线时才会生成风险提醒。"
            : "尚未启用。可在设置中开启日报、周报或风险提醒。"}
        </p>
      )}
      {status?.items?.map((item) => (
        <article key={item.id} className="assistant-bulletin">
          <strong>
            {!item.seen && <span aria-label="未读">• </span>}
            {item.title}
          </strong>
          <p>{item.detail}</p>
          <div className="assistant-row">
            <time className="assistant-hint">{formatShanghaiDateTime(item.at)}</time>
            {ask && (
              <VibeButton type="button" size="compact" variant="outline" onClick={() => ask(item.question)}>
                继续分析
              </VibeButton>
            )}
          </div>
        </article>
      ))}
    </section>
  );
}
