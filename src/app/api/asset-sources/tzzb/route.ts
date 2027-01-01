import { accountPortfolio } from "@/domain/account-portfolio";
import { z } from "zod";
import { allowsTzzbRenewal, localTzzbHost, localTzzbRequest, localTzzbSession, tzzbEnabled } from "@/server/asset-source-plugins/tzzb-access";
import { localTzzbSync } from "@/server/asset-source-plugins/tzzb-sync";
import { readCookie } from "@/server/auth/cookies";
import { rejectCrossOrigin } from "@/server/auth/request-origin";
import { lookupSession, onSessionInvalidated, SESSION_COOKIE } from "@/server/auth/session";
import { getServices } from "@/server/composition";
import { hasTzzbSource, previewIssues, type TzzbEvent } from "@/shared/tzzb-preview";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

async function hasBody(request: Request) {
  if (!request.body) return false;
  const reader = request.body.getReader();
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return false;
      if (value.length) return true;
    }
  } finally { reader.releaseLock(); }
}

export async function POST(request: Request) {
  const url = new URL(request.url);
  const action = request.headers.get("x-kanban-tzzb");
  if (!localTzzbHost(request.headers) || url.search) return new Response(null, { status: 404 });
  if (!localTzzbRequest(request) || rejectCrossOrigin(request) ||
      (action !== "history" && action !== "catalog" && action !== "portfolio" && action !== "connect" && action !== "reauthorize" && action !== "status" && action !== "verify" && action !== "sync" && action !== "disconnect" && action !== "restore" && action !== "delete-source-data")) {
    return new Response(null, { status: 403 });
  }
  const token = readCookie(request, SESSION_COOKIE);
  const { auth, clock, pluginManagement } = getServices();
  if (!token || !(await auth.currentSession())) return new Response(null, { status: 401 });

  if (!localTzzbSession(request.headers)) return new Response(null, { status: 403 });
  const mode = request.headers.get("x-kanban-mode");
  const renewable = mode === "renewable-assets";
  // Both modes require explicit consent to the initial asset sync.
  if ((action === "connect" || action === "reauthorize") &&
      (renewable ? !allowsTzzbRenewal() : mode !== "manual-assets")) {
    return new Response(null, { status: 409 });
  }
  const enabled = () => tzzbEnabled(pluginManagement?.status());
  if (action !== "disconnect" && action !== "delete-source-data" && !enabled()) return new Response(null, { status: 404 });
  const connection = localTzzbSync();
  await connection.ready;
  const valid = () => !request.signal.aborted && !!lookupSession(token, clock.now());
  if (!valid()) return new Response(null, { status: 401 });
  if (action === "catalog") {
    if (await hasBody(request)) return new Response(null, { status: 400 });
    const tools = await connection.catalog(() => valid() && enabled()).catch(() => null);
    if (!valid()) return new Response(null, { status: 401 });
    return Response.json(tools ? { tools } : { error: "工具目录不可用，请检查连接状态。" }, {
      status: tools ? 200 : 409,
      headers: { "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" },
    });
  }
  if (action === "history") {
    const revision = request.headers.get("x-kanban-revision");
    const input = z.object({ key: z.uuid(), day: z.iso.date().optional() }).strict()
      .safeParse(await request.json().catch(() => null));
    if (!revision || !input.success) return new Response(null, { status: 400 });
    const result = await connection.history(input.data.key, input.data.day, revision, () => valid() && enabled())
      .catch(() => null);
    if (!valid()) return new Response(null, { status: 401 });
    if (!enabled()) return new Response(null, { status: 404 });
    return Response.json(result ?? { issue: "unavailable" }, {
      status: result && !("issue" in result) ? 200 : 409,
      headers: { "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" },
    });
  }
  if (action === "portfolio") {
    const revision = request.headers.get("x-kanban-revision");
    const input = z.object({ key: z.uuid(), portfolio: accountPortfolio }).strict()
      .safeParse(await request.json().catch(() => null));
    if (!revision || !input.success) return Response.json({ error: "请核对账户和分类。" }, { status: 400 });
    const saved = await connection.setPortfolio(input.data.key, input.data.portfolio, revision, () => valid() && enabled());
    return saved ? Response.json({ ok: true }) :
      Response.json({ error: "账户已变化，请刷新后重新选择。" }, { status: 409 });
  }
  if (action === "disconnect" || action === "restore" || action === "delete-source-data") {
    const revision = request.headers.get("x-kanban-revision");
    if (!revision || await hasBody(request) || (action === "delete-source-data" &&
        request.headers.get("x-kanban-confirmation") !== "DELETE_SOURCE_DATA")) {
      return Response.json({ error: "请在账户设置中重新确认整份授权的操作。" }, { status: 400 });
    }
    const issue = await connection.change(action, revision, valid);
    if (!valid()) return new Response(null, { status: 401 });
    if (issue === "revokeLocal") return Response.json({ ok: true, revocationUnconfirmed: true });
    if (issue) return Response.json({
      error: issue === "busy" ? "来源正在使用或已变更，请刷新页面后重新核对。" : previewIssues[issue],
    }, { status: issue === "storage" ? 500 : 409 });
    return Response.json({ ok: true });
  }
  if (action === "status" || action === "verify" || action === "sync") {
    const verified = action === "verify" || action === "sync"
      ? await connection.check(action, () => valid() && enabled()) : undefined;
    const status = connection.status();
    if (hasTzzbSource(status) && request.headers.get("x-kanban-view") === "assets") {
      status.assets = await connection.assets();
      if (!enabled()) return new Response(null, { status: 404 });
    }
    if (!valid()) return new Response(null, { status: 401 });
    return Response.json({ status, verified }, {
      headers: { "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" },
    });
  }

  const revision = request.headers.get("x-kanban-revision");
  if (action === "reauthorize" && (!revision || revision !== connection.status().revision)) {
    return new Response(null, { status: 409 });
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
      void connection.connect(abort.signal, send, action, renewable, () => valid() && enabled(), revision).then(send)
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
