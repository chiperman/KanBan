"use client";

import { useEffect, useState } from "react";
import { ASSISTANT_INBOX_CHANGED, type InboxState } from "@/shared/assistant-profile";
import { OWNER_LOCK_EVENT } from "@/shared/session-policy";
import { assistantRequest } from "./request";

export function useInboxStatus(active: boolean) {
  const [unread, setUnread] = useState(0);
  useEffect(() => {
    if (!active) return;
    const controller = new AbortController();
    const { signal } = controller;
    let timer: number | undefined;
    let checking = false;
    let pending = false;
    async function check() {
      if (document.hidden || signal.aborted) return;
      if (checking) {
        pending = true;
        return;
      }
      checking = true;
      window.clearTimeout(timer);
      try {
        const status = await assistantRequest<InboxState>("inbox", "GET", undefined, signal);
        if (signal.aborted) return;
        setUnread(status.unread);
        if (!status.enabled) return;
        const result = await assistantRequest<InboxState>("inbox", "POST", { action: "check", list: false }, signal);
        if (signal.aborted) return;
        setUnread(result.unread);
      } catch {
        /* 断网不会阻塞资产页面。打开提醒面板可主动重试。 */
      } finally {
        checking = false;
        if (!signal.aborted && pending) {
          pending = false;
          void check();
        }
      }
      if (!signal.aborted) timer = window.setTimeout(check, 300000);
    }
    const lock = () => {
      controller.abort();
      window.clearTimeout(timer);
      setUnread(0);
    };
    const show = () => {
      if (!document.hidden && timer !== undefined) void check();
    };
    window.addEventListener(OWNER_LOCK_EVENT, lock);
    window.addEventListener(ASSISTANT_INBOX_CHANGED, check);
    document.addEventListener("visibilitychange", show);
    timer = window.setTimeout(check, 500);
    return () => {
      controller.abort();
      window.clearTimeout(timer);
      window.removeEventListener(OWNER_LOCK_EVENT, lock);
      window.removeEventListener(ASSISTANT_INBOX_CHANGED, check);
      document.removeEventListener("visibilitychange", show);
    };
  }, [active]);
  return unread;
}
