import { localTzzbHost, localTzzbRequest, localTzzbSession, localTzzbManualOnly } from "@/server/asset-source-plugins/tzzb-access";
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
      (action !== "connect" && action !== "reauthorize" && action !== "status" && action !== "sync" && action !== "disconnect")) {
    return new Response(null, { status: 403 });
  }
  const token = readCookie(request, SESSION_COOKIE);
  const { auth, clock } = getServices();
  if (!token || !(await auth.currentSession())) return new Response(null, { status: 401 });

  if (!localTzzbSession(request.headers)) return new Response(null, { status: 403 });
  const mode = request.headers.get("x-kanban-mode");
  const broker = request.headers.get("x-kanban-broker");
  if ((action === "connect" || action === "reauthorize") &&
      (mode !== (localTzzbManualOnly() ? "manual" : "automatic") || (broker !== "named" && broker !== "confirmed"))) {
    return new Response(null, { status: 409 });
  }
  const connection = localTzzbSync();
  await connection.ready;
  const valid = () => !request.signal.aborted && !!lookupSession(token, clock.now());
  if (!valid()) return new Response(null, { status: 401 });
  if (action === "status" || action === "sync" || action === "disconnect") {
    if (action === "sync") await connection.sync("manual");
    const issue = action === "disconnect" ? await connection.disconnect() : null;
    if (!valid()) return new Response(null, { status: 401 });
    return Response.json({ status: connection.status(), issue }, {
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
      void connection.connect(abort.signal, send, action, {
        manualOnly: mode === "manual", confirmedUnnamed: broker === "confirmed",
      }, valid).then(send)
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
