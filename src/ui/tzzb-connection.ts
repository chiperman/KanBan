"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { tzzbExpiresAt } from "@/domain/tzzb-holdings";
import { OWNER_LOCK_EVENT } from "@/shared/session-policy";
import { isPreviewLaunchUrl, tzzbSite, type TzzbAuthorization, type TzzbConsent, type TzzbEvent, type TzzbIssue, type TzzbStatus } from "@/shared/tzzb-preview";
import { lockOnUnauthorizedResponse } from "./owner-request-lock";

type State = Extract<TzzbEvent, { phase: "connected" | "error" }> | { phase: "loading" } | { phase: "idle"; disconnected?: boolean };
type Progress = { phase: "opening" } | { phase: "waiting"; link?: string } | { phase: "finishing" };
type Authorization = Progress | Extract<TzzbEvent, { phase: "error" }> |
  { phase: "updated" };
type Attempt = { controller: AbortController; popup: Window | null };
type Action = "status" | "sync" | "disconnect";

function request(action: Action | TzzbAuthorization, signal: AbortSignal, consent?: TzzbConsent) {
  const headers = new Headers({ "x-kanban-tzzb": action });
  if (consent) {
    headers.set("x-kanban-mode", consent.manualOnly ? "manual" : "automatic");
    headers.set("x-kanban-broker", consent.confirmedUnnamed ? "confirmed" : "named");
  }
  return fetch("/api/asset-sources/tzzb", {
    method: "POST", headers,
    signal, cache: "no-store", redirect: "error",
  });
}

async function authorize(action: TzzbAuthorization, attempt: Attempt, consent: TzzbConsent, update: (state: Progress) => void) {
  const { controller } = attempt;
  const response = await request(action, controller.signal, consent);
  if (response.status === 409) return { phase: "error", issue: "consent" } as const;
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
      else if (event.phase === "error" || event.phase === "connected") return event;
      else throw new Error();
    }
  }
}

export function useTzzbConnection(initial?: TzzbStatus) {
  const [state, setState] = useState<State>(() => initial?.connected
    ? { phase: "connected", status: initial } : { phase: "loading" });
  const [pending, setPending] = useState<Action | null>(null);
  // Authorization is separate from the active account. A cancelled consent
  // window must never send a connected user back through the setup wizard.
  const [authorization, setAuthorization] = useState<Authorization | null>(null);
  const progress = authorization?.phase === "error" || authorization?.phase === "updated" ? null : authorization;
  const active = useRef<Attempt | null>(null);
  const cancel = useCallback(() => {
    const attempt = active.current;
    active.current = null;
    attempt?.controller.abort();
    attempt?.popup?.close();
  }, []);
  const clear = useCallback(() => {
    cancel();
    setAuthorization(null);
    setState({ phase: "idle" });
    setPending(null);
  }, [cancel]);

  const perform = useCallback(async (action: Action) => {
    if (active.current) return;
    const attempt = { controller: new AbortController(), popup: null };
    active.current = attempt;
    setPending(action);
    if (action !== "status") setAuthorization(null);
    try {
      const response = await request(action, attempt.controller.signal);
      if (lockOnUnauthorizedResponse(response)) return;
      if (!response.ok) throw new Error();
      const { status, issue }: { status: TzzbStatus; issue: TzzbIssue | null } = await response.json();
      if (active.current !== attempt) return;
      const problem = issue ?? status.issue;
      if (status.connected) setState({ phase: "connected", status: { ...status, issue: problem } });
      else {
        setAuthorization(null);
        setState(problem ? { phase: "error", issue: problem } : { phase: "idle", disconnected: action === "disconnect" });
      }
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
    if (window.location.origin !== tzzbSite(process.env.NODE_ENV)?.origin) return;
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

  const snapshot = state.phase === "connected" && !state.status.issue ? state.status.snapshot : null;
  useEffect(() => {
    if (!snapshot?.syncedAt) return;
    const timer = window.setTimeout(() => {
      setState(previous => previous.phase === "connected" && !previous.status.issue && previous.status.snapshot === snapshot
        ? { ...previous, status: { ...previous.status, issue: "stale" } } : previous);
    }, Math.max(0, tzzbExpiresAt(snapshot) - Date.now()));
    return () => clearTimeout(timer);
  }, [snapshot]);

  // The backend schedules reads. This tab only picks up the in-memory result.
  useEffect(() => {
    if (window.location.origin !== tzzbSite(process.env.NODE_ENV)?.origin || pending || progress ||
        (state.phase !== "connected" && state.phase !== "idle")) return;
    const update = () => { if (document.visibilityState === "visible") void perform("status"); };
    const status = state.phase === "connected" ? state.status : null;
    const deadline = status?.refreshUntil ?? status?.accessUntil;
    const next = status?.nextReadAt ?? (deadline && deadline > Date.now() ? deadline : null);
    const delay = status?.running ? 2000 : next ? Math.min(60_000, Math.max(2000, next + 1000 - Date.now())) : 60_000;
    const timer = status ? window.setTimeout(update, delay) : undefined;
    document.addEventListener("visibilitychange", update);
    return () => {
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", update);
    };
  }, [state, pending, progress, perform]);

  function cancelAuthorization() {
    if (!progress || progress.phase === "finishing") return;
    cancel();
    setAuthorization(null);
    if (state.phase === "connected") void perform("status");
  }

  function start(consent: TzzbConsent) {
    if (active.current) return;
    const replacing = state.phase === "connected";
    const popup = window.open("about:blank", "_blank");
    if (popup) {
      popup.opener = null;
      popup.document.title = "KanBan · 同花顺投资账本";
      popup.document.body.textContent = "正在打开同花顺授权页…";
    }
    const attempt = { controller: new AbortController(), popup };
    active.current = attempt;
    if (!replacing) setState({ phase: "idle" });
    setAuthorization({ phase: "opening" });
    let finishing = false;
    void authorize(replacing ? "reauthorize" : "connect", attempt, consent, next => {
      finishing = next.phase === "finishing";
      if (active.current === attempt) setAuthorization(next);
    }).then(result => {
      if (!result || active.current !== attempt) return;
      if (replacing && result.phase === "error") {
        setAuthorization(result);
        return;
      }
      setState(result);
      setAuthorization(replacing && result.phase === "connected"
        ? { phase: "updated" } : null);
    }).catch(() => {
      if (active.current !== attempt) return;
      const failure = { phase: "error", issue: finishing ? "revokeLocal" : "connection",
        diagnostic: { stage: "channel", category: "failed" } } as const;
      setAuthorization(replacing ? failure : null);
      if (!replacing) setState(failure);
    }).finally(() => {
      attempt.controller.abort();
      attempt.popup?.close();
      if (active.current === attempt) active.current = null;
    });
  }

  return { state, pending, start, clear, perform, authorization, progress, cancelAuthorization };
}
