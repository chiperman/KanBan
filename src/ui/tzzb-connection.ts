"use client";

import { useSearchParams } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { OWNER_LOCK_EVENT } from "@/shared/session-policy";
import { hasTzzbSource, isPreviewLaunchUrl, tzzbSite, type TzzbAuthorization, type TzzbEvent, type TzzbStatus } from "@/shared/tzzb-preview";
import { lockOnUnauthorizedResponse } from "./owner-request-lock";

type State = { phase: "connected"; status: TzzbStatus; verified?: boolean } |
  (Extract<TzzbEvent, { phase: "error" }> & { deleted?: true }) | { phase: "idle"; checked?: boolean };
type Progress = { phase: "opening" } | { phase: "waiting"; link?: string } | { phase: "finishing" };
type Authorization = Progress | Extract<TzzbEvent, { phase: "error" }> |
  { phase: "updated" };
type Attempt = { action: Action | TzzbAuthorization; controller: AbortController; popup: Window | null };
type Action = "status" | "sync" | "verify";

function request(action: Action | TzzbAuthorization, signal: AbortSignal, assets = false, revision?: string, renewable = false) {
  const headers = new Headers({ "x-kanban-tzzb": action });
  if (revision) headers.set("x-kanban-revision", revision);
  if (assets) headers.set("x-kanban-view", "assets");
  if (action === "connect" || action === "reauthorize") headers.set("x-kanban-mode", renewable ? "renewable-assets" : "manual-assets");
  return fetch("/api/asset-sources/tzzb", {
    method: "POST", headers,
    signal, cache: "no-store", redirect: "error",
  });
}

async function authorize(action: TzzbAuthorization, attempt: Attempt, renewable: boolean, update: (state: Progress) => void, revision?: string) {
  const { controller } = attempt;
  const response = await request(action, controller.signal, false, revision, renewable);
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

export function useTzzbConnection(initial?: TzzbStatus, enabled = true) {
  const home = !initial;
  const demo = useSearchParams().getAll("mode").includes("demo");
  const [state, setState] = useState<State>(() => initial && hasTzzbSource(initial)
    ? { phase: "connected", status: initial }
    : initial?.issue ? { phase: "error", issue: initial.issue } : { phase: "idle" });
  const [pending, setPending] = useState<Action | null>(null);
  // Authorization is separate from the active connection. A cancelled consent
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

  function deleted() {
    cancel();
    setAuthorization(null);
    setPending(null);
    setState({ phase: "error", issue: "revokeLocal", deleted: true });
  }

  const perform = useCallback(async (action: Action, afterAuthorization = false) => {
    if (active.current) {
      // A background status read must never swallow an explicit verification.
      if ((action !== "verify" && action !== "sync") || active.current.action !== "status") return;
      active.current.controller.abort();
    }
    const attempt = { action, controller: new AbortController(), popup: null };
    active.current = attempt;
    setPending(action);
    if (action !== "status") {
      // Keep unresolved authorization warnings visible until a server response replaces them.
      setAuthorization(current => current?.phase === "error" &&
        (current.issue === "revokeLocal" || current.issue === "storage") ? current : null);
    }
    try {
      const response = await request(action, attempt.controller.signal, true);
      if (home && (response.status === 403 || response.status === 404)) {
        if (active.current === attempt) setState({ phase: "idle", checked: true });
        return;
      }
      if (lockOnUnauthorizedResponse(response)) return;
      if (!response.ok) throw new Error();
      const { status, verified }: { status: TzzbStatus; verified?: boolean } = await response.json();
      if (active.current !== attempt) return;
      const checking = action === "verify" || action === "sync";
      const passed = checking && verified === true && !!status.lastVerifiedAt && !status.running;
      let problem = status.issue;
      if (checking && !passed && !problem) problem = status.running ? "busy" : "verificationUnknown";
      if (hasTzzbSource(status)) {
        if (action === "verify") setAuthorization(null);
        setState({ phase: "connected", verified: passed && !problem, status: { ...status, issue: problem } });
      } else {
        setAuthorization(null);
        // An empty local status after a rejected grant must not erase its diagnostic.
        setState(previous => {
          if (afterAuthorization && previous.phase === "error" && !status.running &&
              (!problem || problem === previous.issue)) return previous;
          return problem ? { phase: "error", issue: problem } : { phase: "idle", checked: true };
        });
      }
    } catch {
      if (active.current !== attempt) return;
      setState(previous => {
        if (previous.phase !== "connected") {
          return previous.phase === "error" ? previous : { phase: "error", issue: "connection" };
        }
        const issue = action === "verify" ? "verificationUnknown" : previous.status.issue ?? "connection";
        return { phase: "connected", status: { ...previous.status, issue, running: null } };
      });
    } finally {
      if (active.current === attempt) {
        active.current = null;
        setPending(null);
      }
    }
  }, [home]);

  useEffect(() => {
    if (!enabled || demo || window.location.origin !== tzzbSite(process.env.NODE_ENV)?.origin) return;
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
  }, [cancel, clear, perform, demo, enabled]);

  // The status endpoint only reads local state.
  useEffect(() => {
    if (!enabled || demo || window.location.origin !== tzzbSite(process.env.NODE_ENV)?.origin || pending || progress ||
        (state.phase !== "connected" && state.phase !== "idle")) return;
    const update = () => { if (document.visibilityState === "visible") void perform("status"); };
    const status = state.phase === "connected" ? state.status : null;
    const deadline = status?.refreshUntil ?? status?.accessUntil;
    const next = deadline && deadline > Date.now() ? deadline : null;
    const delay = status?.running ? 2000 : next ? Math.min(60_000, Math.max(500, next + 100 - Date.now())) : 60_000;
    const timer = status ? window.setTimeout(update, delay) : undefined;
    document.addEventListener("visibilitychange", update);
    return () => {
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", update);
    };
  }, [state, pending, progress, perform, demo, enabled]);

  function cancelAuthorization() {
    if (!progress || progress.phase === "finishing") return;
    cancel();
    setAuthorization(null);
    if (state.phase === "connected") void perform("status");
  }

  function start(renewable: boolean) {
    if (active.current) return;
    const replacing = state.phase === "connected";
    const popup = window.open("about:blank", "_blank");
    if (popup) {
      popup.opener = null;
      popup.document.title = "KanBan · 同花顺投资账本";
      popup.document.body.textContent = "正在打开同花顺授权页…";
    }
    const action = replacing ? "reauthorize" : "connect";
    const attempt: Attempt = { action, controller: new AbortController(), popup };
    active.current = attempt;
    setState(replacing ? { phase: "connected", status: state.status } : { phase: "idle" });
    setAuthorization({ phase: "opening" });
    let finishing = false;
    void authorize(action, attempt, renewable, next => {
      finishing = next.phase === "finishing";
      if (active.current === attempt) setAuthorization(next);
    }, replacing ? state.status.revision : undefined).then(result => {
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
      if (active.current === attempt) {
        active.current = null;
        if (replacing || finishing) void perform("status", true);
      }
    });
  }

  const current: State = demo && home ? { phase: "idle", checked: true } : state;
  return { state: current, pending, start, clear, deleted, perform, authorization, progress, cancelAuthorization };
}
