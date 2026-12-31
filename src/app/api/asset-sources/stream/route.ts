import { longbridgeQuoteScope } from "@/server/longbridge-quote-scope";
import { getServices } from "@/server/composition";
import { readCookie } from "@/server/auth/cookies";
import { lookupSession, onSessionInvalidated, SESSION_COOKIE } from "@/server/auth/session";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

function event(encoder: TextEncoder, name: string, value: unknown): Uint8Array {
  return encoder.encode(
    "event: " + name + "\n" +
      "data: " + JSON.stringify(value) + "\n\n",
  );
}

export async function GET(request: Request): Promise<Response> {
  const services = getServices();
  const token = readCookie(request, SESSION_COOKIE);
  if (!token || (await services.auth.currentSession()) === null) {
    return Response.json({ error: "需要所有者身份" }, { status: 401 });
  }

  const params = new URL(request.url).searchParams;
  const scope = params.get("scope");
  if (!scope) return Response.json({ error: "缺少行情范围" }, { status: 400 });
  const requested = new Set(scope.split("."));
  const available = await longbridgeQuoteScope(services, token);
  const targets = available.targets.map(({ source, entries }) => ({
    source, symbols: new Set(entries.filter(entry => requested.has(entry.selector)).map(entry => entry.symbol)),
  }));
  if (available.version !== services.assetSources.version?.() ||
    (params.has("revision") && params.get("revision") !== available.scope.revision) ||
    targets.reduce((count, target) => count + target.symbols.size, 0) !== requested.size) {
    return Response.json({ error: "行情范围已改变" }, { status: 409 });
  }
  const symbols = [...new Set(targets.flatMap(target => [...target.symbols]))];

  const encoder = new TextEncoder();
  let subscription: { close(): void } | null = null;
  let keepAlive: ReturnType<typeof setInterval> | null = null;
  let close = () => undefined as void;
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      let closed = false;
      let unwatchSession = () => undefined as void;
      close = () => {
        if (closed) return;
        closed = true;
        subscription?.close();
        subscription = null;
        if (keepAlive !== null) clearInterval(keepAlive);
        keepAlive = null;
        unwatchSession();
        request.signal.removeEventListener("abort", close);
        try { controller.close(); } catch { /* Consumer may already have cancelled. */ }
      };
      const sessionValid = () => {
        if (closed) return false;
        if (lookupSession(token, services.clock.now()) !== null) return true;
        close();
        return false;
      };
      request.signal.addEventListener("abort", close, { once: true });
      unwatchSession = onSessionInvalidated(token, close);
      if (request.signal.aborted) close();
      if (!sessionValid()) return;
      controller.enqueue(event(encoder, "ready", {
        provider: "longbridge",
        symbols,
        mode: "configured",
      }));
      const enqueue = (name: string, value: unknown) => {
        if (!sessionValid()) return;
        try {
          controller.enqueue(event(encoder, name, value));
        } catch {
          close();
        }
      };
      let version = available.version;
      let checking: Promise<void> | undefined;
      const invalidate = () => {
        enqueue("scope-invalidated", {});
        close();
      };
      // 持仓、权限或绑定可能从另一个进程变更。并发推送共用一次复核，
      // 心跳即使没有数据库写入也复核插件可用性。
      const send = (name: string, value: unknown) => {
        if (!sessionValid()) return;
        try {
          const current = services.assetSources.version?.();
          if (!checking && name !== "heartbeat" && current !== undefined && current === version) {
            enqueue(name, value);
            return;
          }
          checking ??= longbridgeQuoteScope(services, token).then(next => {
            if (next.scope.revision !== available.scope.revision ||
              next.version !== services.assetSources.version?.()) invalidate();
            version = next.version;
          }).catch(invalidate).finally(() => { checking = undefined; });
          void checking.then(() => enqueue(name, value));
        } catch {
          invalidate();
        }
      };
      const subscriptions: { close(): void }[] = [];
      for (const target of targets) {
        if (closed) break;
        if (!target.symbols.size) continue;
        const sourceId = target.source.id;
        try {
          const item = services.longbridgeConnections?.subscribeQuotes(target.source, [...target.symbols],
            (quote, replay) => { if (target.symbols.has(quote.symbol)) send("quote", { sourceId, quote, replay }); },
            status => send("stream-status", { sourceId, ...status }), params.get("retry") === "1");
          if (item) subscriptions.push(item);
          else send("stream-status", { sourceId, state: "error", code: "unavailable" });
        } catch {
          send("stream-status", { sourceId, state: "error", code: "unavailable" });
        }
      }
      const created = { close: () => { for (const item of subscriptions) item?.close(); } };
      // subscribe can synchronously replay quotes and invoke a close callback.
      if (closed) created.close(); else subscription = created;
      if (closed) return;
      keepAlive = setInterval(() => send("heartbeat", {}), 20_000);
    },
    cancel() { close(); },
  });

  return new Response(stream, {
    headers: {
      "cache-control": "no-cache, no-transform",
      connection: "keep-alive",
      "content-type": "text/event-stream; charset=utf-8",
      "x-accel-buffering": "no",
    },
  });
}
