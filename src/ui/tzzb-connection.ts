"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { OWNER_LOCK_EVENT } from "@/shared/session-policy";
import { isPreviewLaunchUrl, type TzzbEvent, type TzzbIssue, type TzzbStatus } from "@/shared/tzzb-preview";
import { lockOnUnauthorizedResponse } from "./owner-request-lock";

type State = Exclude<TzzbEvent, { phase: "authorize" }> |
  { phase: "loading" } | { phase: "idle" } | { phase: "opening" } | { phase: "waiting"; link?: string };
type Attempt = { controller: AbortController; popup: Window | null };
type Authorization = "preview" | "connect";
type Action = "status" | "sync" | "disconnect";

function request(action: Action | Authorization, signal: AbortSignal) {
  return fetch("/api/asset-sources/tzzb", {
    method: "POST", headers: { "x-kanban-tzzb": action },
    signal, cache: "no-store", redirect: "error",
  });
}

async function authorize(action: Authorization, attempt: Attempt, update: (state: State) => void) {
  const { controller } = attempt;
  const response = await request(action, controller.signal);
  if (lockOnUnauthorizedResponse(response)) return;
  if (!response.ok || !response.body) throw new Error();
  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
  let pending = "";
  for (;;) {
    const { done, value } = await reader.read();
    if (done) throw new Error();
    const lines = (pending + value).split("\n");
    pending = lines.pop()!;
    for (const line of lines) {
      controller.signal.throwIfAborted();
      const event: TzzbEvent = JSON.parse(line);
      if (event.phase === "authorize" && isPreviewLaunchUrl(event.url)) {
        const { popup } = attempt;
        if (popup && !popup.closed) {
          popup.location.replace(event.url);
          // The callback closes its own tab. The opener cannot navigate or
          // close the detached window once it leaves our origin.
          attempt.popup = null;
          update({ phase: "waiting" });
        } else update({ phase: "waiting", link: event.url });
      } else if (event.phase === "finishing") update(event);
      else if (event.phase === "result" || event.phase === "error" || event.phase === "connected") {
        update(event);
        return;
      } else throw new Error();
    }
  }
}

export function useTzzbConnection(initial?: TzzbStatus) {
  const [state, setState] = useState<State>(() => initial?.connected
    ? { phase: "connected", status: initial } : { phase: "loading" });
  const [mode, setMode] = useState<Authorization>("connect");
  const [pending, setPending] = useState<Action | null>(null);
  const active = useRef<Attempt | null>(null);
  const cancel = useCallback(() => {
    const attempt = active.current;
    active.current = null;
    attempt?.controller.abort();
    attempt?.popup?.close();
  }, []);
  const clear = useCallback(() => {
    cancel();
    setState({ phase: "idle" });
    setPending(null);
  }, [cancel]);

  const perform = useCallback(async (action: Action) => {
    if (active.current) return;
    const attempt = { controller: new AbortController(), popup: null };
    active.current = attempt;
    setPending(action);
    try {
      const response = await request(action, attempt.controller.signal);
      if (lockOnUnauthorizedResponse(response)) return;
      if (!response.ok) throw new Error();
      const { status, issue }: { status: TzzbStatus; issue: TzzbIssue | null } = await response.json();
      if (active.current !== attempt) return;
      const problem = issue ?? status.issue;
      if (status.connected) setState({ phase: "connected", status: { ...status, issue: problem } });
      else setState(problem ? { phase: "error", issue: problem } : { phase: "idle" });
    } catch {
      if (active.current === attempt) setState(previous => previous.phase === "connected" && action !== "disconnect"
        ? { phase: "connected", status: { ...previous.status, issue: "connection", running: null } }
        : { phase: "error", issue: action === "disconnect" ? "revokeLocal" : "connection" });
    } finally {
      if (active.current === attempt) {
        active.current = null;
        setPending(null);
      }
    }
  }, []);

  useEffect(() => {
    if (window.location.origin !== "http://localhost:3000") return;
    void perform("status");
    const restore = (event: PageTransitionEvent) => { if (event.persisted) void perform("status"); };
    window.addEventListener("pageshow", restore);
    window.addEventListener("pagehide", clear);
    window.addEventListener(OWNER_LOCK_EVENT, clear);
    return () => {
      window.removeEventListener("pageshow", restore);
      window.removeEventListener("pagehide", clear);
      window.removeEventListener(OWNER_LOCK_EVENT, clear);
      cancel();
    };
  }, [cancel, clear, perform]);

  // The backend schedules reads. This tab only picks up the in-memory result.
  useEffect(() => {
    if (window.location.origin !== "http://localhost:3000" || pending ||
        (state.phase !== "connected" && state.phase !== "idle")) return;
    const update = () => { if (document.visibilityState === "visible") void perform("status"); };
    const status = state.phase === "connected" ? state.status : null;
    const next = status?.nextReadAt;
    const delay = status?.running ? 2000 : next ? Math.min(60_000, Math.max(2000, next + 1000 - Date.now())) : 60_000;
    const timer = status ? window.setTimeout(update, delay) : undefined;
    document.addEventListener("visibilitychange", update);
    return () => {
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", update);
    };
  }, [state, pending, perform]);

  function start(action: Authorization) {
    if (active.current) return;
    const popup = window.open("about:blank", "_blank");
    if (popup) {
      popup.opener = null;
      popup.document.title = "KanBan · 同花顺投资账本";
      popup.document.body.textContent = "正在打开同花顺授权页…";
    }
    const attempt = { controller: new AbortController(), popup };
    active.current = attempt;
    setMode(action);
    setState({ phase: "opening" });
    void authorize(action, attempt, next => {
      if (active.current === attempt) setState(next);
    }).catch(() => {
      if (active.current === attempt) setState(previous => ({
        phase: "error", issue: previous.phase === "finishing" ? (action === "connect" ? "revokeLocal" : "revoke") : "connection",
      }));
    }).finally(() => {
      attempt.controller.abort();
      attempt.popup?.close();
      if (active.current === attempt) active.current = null;
    });
  }

  return { state, pending, mode, start, clear, perform };
}
