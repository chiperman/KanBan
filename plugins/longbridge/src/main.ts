import { AsyncLocalStorage } from "node:async_hooks";
import manifest from "../manifest.json";
import { LongbridgeConnections } from "./longbridge-connections";
import { serveAssetSourcePlugin } from "../../sdk/stdio-server";
import type { AssetSourcePluginManifest } from "../../sdk/protocol";
import type { AssetSourceSummary } from "@/server/ports";
import type { LongbridgeAccountIdentity, LongbridgeConnectionState, LongbridgeTransportStatus } from "../../sdk/longbridge-connection";

serveAssetSourcePlugin((_prices, runtime) => {
  const operation = new AsyncLocalStorage<{ pending: Promise<unknown>[]; state?: LongbridgeConnectionState }>();
  const effect = (method: string, input: unknown) => {
    const pending = operation.getStore()?.pending;
    if (!pending) throw new Error("长桥操作上下文已结束");
    const result = runtime.host(method, input); pending.push(result); void result.catch(() => undefined);
  };
  const flush = async () => { await Promise.all(operation.getStore()!.pending.splice(0)); };
  const scoped = <A extends unknown[], R>(run: (...args: A) => Promise<R>) =>
    (...args: A): Promise<R> => operation.run({ pending: [] }, () => run(...args));
  const store = {
    async listSources() {
      const state = await runtime.host("connection.state", {}) as LongbridgeConnectionState;
      operation.getStore()!.state = state;
      return state.sources;
    },
    longbridgeAccount(id: string, expected: LongbridgeConnectionState["sources"][number]) {
      const state = operation.getStore()?.state;
      const source = state?.sources.find(item => item.id === id);
      if (source?.bindingInvalid) throw new Error("长桥来源身份记录冲突，请先核对原来源");
      if (!source || source.kind !== "longbridge" || source.accountId !== expected.accountId ||
          source.credentialReference !== expected.credentialReference ||
          (source.lifecycle === "disconnected" && expected.lifecycle !== "disconnected")) {
        throw new Error("长桥来源绑定已改变，请重新连接原账户");
      }
      return state && Object.hasOwn(state.accounts, id) ? state.accounts[id] : null;
    },
    longbridgeTransport: (id: string) => operation.getStore()?.state?.transports[id] ?? null,
    recordLongbridgeTransport(reference: string, status: LongbridgeTransportStatus) {
      effect("connection.transport", { reference, status });
    },
  };
  const connection = new LongbridgeConnections(store);
  const authorization = async (input: Record<string, unknown>, at: string) => {
    await store.listSources();
    if (input.connectionMode !== "cli" || "code" in input ||
        (input.sourceId !== undefined && (typeof input.sourceId !== "string" || !input.sourceId.trim()))) {
      throw new Error("请使用长桥 CLI 连接原账户");
    }
    const value = await connection.previewConnection(input.connectionMode, at, input.sourceId);
    await flush(); return { ...value, investmentBookId: "us-stocks" as const };
  };
  return {
    manifest: manifest as AssetSourcePluginManifest,
    read: scoped(async (request, context) => { await store.listSources(); const value = await connection.refresh({ ...request, ...context }); await flush(); return value; }),
    authorize: scoped(authorization),
    revalidate: scoped(async (previous, observedAt) => {
      await store.listSources(); const result = await connection.revalidate({ credentials: previous.credentials, observedAt });
      await flush(); return { ...result, investmentBookId: "us-stocks" };
    }),
    call: scoped(async (method, raw, context) => {
      const p = raw as { args: unknown[] };
      await store.listSources();
      let result: unknown;
      switch (method) {
        case "status": result = await connection.status(p.args[0] as string | undefined); break;
        case "checkCli": result = await connection.checkCli(p.args[0] as string | undefined); break;
        case "loginCli": result = await connection.loginCli(p.args[0] as string); break;
        case "holdingCandlesticks": result = await connection.holdingCandlesticks.readCandlesticks(p.args[0] as never); break;
        case "holdingTrend": result = await connection.holdingCandlesticks.readFiveDayTrend(p.args[0] as never); break;
        case "benchmarkCandlesticks": result = await connection.benchmarkCandlesticks.readDailyCandlesticks(p.args[0] as never); break;
        case "settlementCandles": result = await connection.settlementCandles.readDailyCandles(p.args[0] as never); break;
        case "tradingCalendar": result = await connection.tradingCalendar.readTradingDays(p.args[0] as never); break;
        case "dailyAsset": result = await connection.readDailyAsset(p.args[0] as AssetSourceSummary, p.args[1] as LongbridgeAccountIdentity, p.args[2] as string[], context.signal); break;
        case "subscribeQuotes": {
          const sub = connection.subscribeQuotes(p.args[0] as AssetSourceSummary, p.args[1] as string[],
            (quote, replay) => context.notify({ type: "quote", value: quote, replay }),
            status => { context.notify({ type: "status", value: status }); void flush().catch(() => undefined); },
            p.args[2] === true, () => context.notify({ type: "verified" }));
          try { await new Promise<void>(resolve => {
            if (context.signal.aborted) resolve(); else context.signal.addEventListener("abort", () => resolve(), { once: true });
          }); } finally { sub.close(); }
          break;
        }
        default: throw new Error("不支持的长桥插件能力");
      }
      await flush(); return result ?? null;
    }),
  };
});
