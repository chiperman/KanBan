import { canReadLongbridgeQuotes, isRefreshableAssetSource, matchesSourceConnection } from "@/domain/asset-sources";
import { longbridgeQuoteSymbols, quoteSelector } from "@/domain/longbridge-symbols";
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

  const scope = new URL(request.url).searchParams.get("scope");
  if (!scope) return Response.json({ error: "缺少行情范围" }, { status: 400 });
  const requested = new Set(scope.split("."));
  const connections = (await services.assetSources.listConnections()).filter(source =>
    source.kind === "longbridge" && isRefreshableAssetSource(source),
  );
  const sources = (await Promise.all(connections.map(async connection => {
    const source = await services.assetSources.get(connection.id);
    return source && canReadLongbridgeQuotes(source) && matchesSourceConnection(source, connection) ? source : undefined;
  }))).filter(source => source !== undefined);
  const targets = await Promise.all(sources.map(async source => {
    const held = longbridgeQuoteSymbols(source.snapshot.holdings);
    const keys = await Promise.all(held.map(symbol => quoteSelector(source.id, source.accountId, symbol)));
    return { source, symbols: new Set(held.filter((_, index) => requested.has(keys[index]))) };
  }));
  const symbols = [...new Set(targets.flatMap(target => [...target.symbols]))];
  if (!symbols.length) return Response.json({ error: "行情范围已改变" }, { status: 409 });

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
      const send = (name: string, value: unknown) => {
        if (!sessionValid()) return;
        try {
          controller.enqueue(event(encoder, name, value));
        } catch {
          close();
        }
      };
      const subscriptions: { close(): void }[] = [];
      for (const target of targets) {
        if (closed) break;
        if (!target.symbols.size) continue;
        const sourceId = target.source.id;
        try {
          const item = services.longbridgeConnections?.subscribeQuotes(target.source, [...target.symbols],
            quote => { if (target.symbols.has(quote.symbol)) send("quote", { sourceId, quote }); },
            status => send("stream-status", { sourceId, ...status }));
          if (item) subscriptions.push(item);
        } catch {
          send("stream-status", { sourceId, state: "error", code: "unavailable" });
        }
      }
      const created = { close: () => { for (const item of subscriptions) item?.close(); } };
      // subscribe can synchronously replay quotes and invoke a close callback.
      if (closed) created.close(); else subscription = created;
      if (closed) return;
      keepAlive = setInterval(() => {
        if (!sessionValid()) return;
        try {
          controller.enqueue(event(encoder, "heartbeat", {}));
        } catch {
          close();
        }
      }, 20_000);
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
