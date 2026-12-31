import { localTzzbHost, localTzzbRequest, localTzzbSession, tzzbEnabled } from "@/server/asset-source-plugins/tzzb-access";
import { localTzzbSync } from "@/server/asset-source-plugins/tzzb-sync";
import { readCookie } from "@/server/auth/cookies";
import { rejectCrossOrigin } from "@/server/auth/request-origin";
import { lookupSession, onSessionInvalidated, SESSION_COOKIE } from "@/server/auth/session";
import { getServices } from "@/server/composition";
import type { TzzbEvent } from "@/shared/tzzb-preview";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function POST(request: Request) {
  const url = new URL(request.url);
  const action = request.headers.get("x-kanban-tzzb");
  if (!localTzzbHost(request.headers) || url.search) return new Response(null, { status: 404 });
  if (!localTzzbRequest(request) || rejectCrossOrigin(request) ||
      (action !== "connect" && action !== "reauthorize" && action !== "status" && action !== "verify" && action !== "sync" && action !== "disconnect")) {
    return new Response(null, { status: 403 });
  }
  const token = readCookie(request, SESSION_COOKIE);
  const { auth, clock, pluginManagement } = getServices();
  if (!token || !(await auth.currentSession())) return new Response(null, { status: 401 });

  if (!localTzzbSession(request.headers)) return new Response(null, { status: 403 });
  const mode = request.headers.get("x-kanban-mode");
  // Reject stale pages requesting renewal. Never silently change the owner's consent.
  if ((action === "connect" || action === "reauthorize") && mode !== "manual-assets") {
    return new Response(null, { status: 409 });
  }
  const enabled = () => tzzbEnabled(pluginManagement?.status());
  if (action !== "disconnect" && !enabled()) return new Response(null, { status: 404 });
  const connection = localTzzbSync();
  await connection.ready;
  const valid = () => !request.signal.aborted && !!lookupSession(token, clock.now());
  if (!valid()) return new Response(null, { status: 401 });
  if (action === "status" || action === "verify" || action === "sync" || action === "disconnect") {
    const verified = action === "verify" || action === "sync"
      ? await connection.check(action, () => valid() && enabled()) : undefined;
    const issue = action === "disconnect" ? await connection.disconnect() : null;
    const status = connection.status();
    if (status.connected && action !== "disconnect" && request.headers.get("x-kanban-view") === "assets") {
      status.assets = await connection.assets();
      if (!enabled()) return new Response(null, { status: 404 });
    }
    if (!valid()) return new Response(null, { status: 401 });
    return Response.json({ status, issue, verified }, {
      headers: { "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" },
    });
  }

  const encoder = new TextEncoder();
  const abort = new AbortController();
  let close = () => undefined as void;
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      let unwatch = () => undefined as void;
      close = () => {
        if (abort.signal.aborted) return;
        abort.abort();
        request.signal.removeEventListener("abort", close);
        unwatch();
        try { controller.close(); } catch { /* The browser may already have left. */ }
      };
      request.signal.addEventListener("abort", close, { once: true });
      unwatch = onSessionInvalidated(token, close);
      if (request.signal.aborted || !lookupSession(token, clock.now())) return close();
      const send = (event: TzzbEvent) => {
        if (event.phase === "error" && event.diagnostic) {
          console.warn("[tzzb-local]", event.diagnostic.stage, event.diagnostic.category);
        }
        if (abort.signal.aborted || !lookupSession(token, clock.now())) return close();
        try {
          controller.enqueue(encoder.encode(JSON.stringify(event) + "\n"));
        } catch { close(); }
      };
      void connection.connect(abort.signal, send, action, () => valid() && enabled()).then(send)
        .catch(() => send({ phase: "error", issue: "connection", diagnostic: { stage: "channel", category: "failed" } }))
        .finally(close);
    },
    cancel() { close(); },
  });
  return new Response(stream, { headers: {
    "Content-Type": "application/x-ndjson; charset=utf-8",
    "Cache-Control": "private, no-store, no-transform",
    "X-Content-Type-Options": "nosniff",
    "X-Accel-Buffering": "no",
  } });
}
