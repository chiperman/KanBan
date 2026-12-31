import type { LongbridgeConnections } from "@/server/asset-sources/longbridge-connections";
import type { AssetSourceRefresher } from "@/server/ports";
import { requireLongbridgeCli, type LongbridgeConnectionState, type LongbridgeTransportStatus } from "@/server/asset-sources/longbridge-connection";
import { originalAccount, verifyNewAccount, verifyReconnect } from "../../../plugins/sdk/longbridge-binding";
import type { AssetSourcePlugin, AssetSourcePluginAuthorization } from "./protocol";
import { PluginSession, type PluginPackage } from "./stdio-host";
import { AssetSourcePluginUnavailableError } from "@/server/asset-sync-diagnostics";
import { isIsoInstant } from "@/shared/guards";

interface ConnectionStore {
 longbridgeConnectionState(): LongbridgeConnectionState;
 recordLongbridgeTransport(reference: string, status: LongbridgeTransportStatus): void;
}
const context = (signal = AbortSignal.timeout(60_000)) => ({ signal, persistCredentials: async () => { throw new Error("插件不能改写外部授权引用"); } });
/** 跨进程错误会被脱敏，先用本地连接记录给出可操作的提示。 */
function checkSources(state: LongbridgeConnectionState, sourceId?: string) {
 if (sourceId !== undefined) {
   const source = state.sources.find(item => item.id === sourceId);
   if (!source) throw new Error("长桥来源不存在");
   originalAccount(source, state.accounts[source.id] ?? null);
   return;
 }
 for (const source of state.sources) {
   if (source.lifecycle === "disconnected" && source.historyOnly) continue;
   originalAccount(source, state.accounts[source.id] ?? null);
 }
}

export function longbridgePluginClient(loadPackage: () => PluginPackage | undefined, store: ConnectionStore) {
 let queries: PluginSession | undefined, quotes: PluginSession | undefined;
 let active: PluginPackage | undefined;
 const close = () => {
   queries?.close();
   quotes?.close();
   queries = quotes = undefined;
 };
 const selectPackage = (pkg: PluginPackage | undefined) => {
   if (pkg !== active || !pkg?.available()) { close(); active = pkg; }
 };
 const createWorker = (pkg: PluginPackage) => new PluginSession(pkg, undefined, undefined, async (method, raw) => {
   if (method === "connection.state") return store.longbridgeConnectionState();
   const p = raw as { reference?: string; status?: LongbridgeTransportStatus };
   if (method === "connection.transport" && typeof p.reference === "string" && p.reference.trim() &&
       p.status && p.status.transport === "cli" && isIsoInstant(p.status.at)) {
     // During preview a reference need not exist yet. The store only updates matching sources.
     const { transport, at } = p.status;
     store.recordLongbridgeTransport(p.reference, { transport, at }); return null;
   }
   throw new Error("不支持插件请求的账户能力");
 });
 const invoke = async (method: string, params: unknown, signal?: AbortSignal, event?: (event: unknown) => void) => {
   const pkg = loadPackage();
   selectPackage(pkg);
   if (!pkg?.available()) throw new AssetSourcePluginUnavailableError();
   // 普通请求超时会终止整个进程组。行情流按需共用独立的插件进程。
   const worker = event ? (quotes ??= createWorker(pkg)) : (queries ??= createWorker(pkg));
   return worker.invoke(method, params, context(signal), 60_000, event);
 };
 const call = async <T>(method: string, args: unknown[], signal?: AbortSignal): Promise<T> => await invoke("extension.call", { method, input: { args } }, signal) as T;
 const plugin = (pkg: PluginPackage | undefined): AssetSourcePlugin | undefined => {
   selectPackage(pkg);
   if (!pkg) return undefined;
   const invokeBound = (...args: Parameters<typeof invoke>) => {
     if (!pkg.available()) throw new AssetSourcePluginUnavailableError();
     return invoke(...args);
   };
   return {
   manifest: pkg.manifest, available: pkg.available,
   read: async (request, ctx) => await invokeBound("assets.read", request, ctx.signal) as Awaited<ReturnType<AssetSourceRefresher["refresh"]>>,
   authorize: async (input, observedAt, ctx) => {
     if (input.sourceId !== undefined && typeof input.sourceId !== "string") throw new Error("长桥来源无效");
     checkSources(store.longbridgeConnectionState(), input.sourceId);
     return await invokeBound("authorization.preview", { input, observedAt }, ctx.signal) as AssetSourcePluginAuthorization;
   },
   revalidate: async (authorization, observedAt, ctx) => {
     const state = store.longbridgeConnectionState();
     const { account, accountId } = requireLongbridgeCli(authorization.credentials, authorization.account.id);
     const source = state.sources.find(item => item.accountId === accountId);
     if (source) verifyReconnect(source, state.accounts[source.id] ?? null, account);
     else if (verifyNewAccount(state.sources, account, item => state.accounts[item.id] ?? null) !== accountId) {
       throw new Error("长桥账户编号不一致，请重新预览");
     }
     return await invokeBound("authorization.revalidate", { authorization, observedAt }, ctx.signal) as AssetSourcePluginAuthorization;
   },
 };
 };
 const client: Pick<LongbridgeConnections, "status" | "checkCli" | "loginCli" | "subscribeQuotes" | "readDailyAsset" | "holdingCandlesticks" | "benchmarkCandlesticks" | "settlementCandles" | "tradingCalendar"> = {
   status: async sourceId => {
     if (sourceId !== undefined) checkSources(store.longbridgeConnectionState(), sourceId);
     return call("status", [sourceId]);
   },
   loginCli: code => call("loginCli", [code]),
   checkCli: async sourceId => {
     if (sourceId !== undefined) checkSources(store.longbridgeConnectionState(), sourceId);
     return call("checkCli", [sourceId]);
   },
   readDailyAsset: (source, account, days, signal) => call("dailyAsset", [source, account, days], signal),
   holdingCandlesticks: { readCandlesticks: input => call("holdingCandlesticks", [input]), readFiveDayTrend: input => call("holdingTrend", [input]) },
   benchmarkCandlesticks: { readDailyCandlesticks: input => call("benchmarkCandlesticks", [input]) },
   settlementCandles: { readDailyCandles: input => call("settlementCandles", [input]) },
   tradingCalendar: { readTradingDays: input => call("tradingCalendar", [input]) },
   subscribeQuotes(source, symbols, listener, status, retryNow) {
     const controller = new AbortController();
     // 休市也会每 15 秒复核绑定。网页心跳和报价频率都不能证明行情进程仍然响应。
     let watchdog: ReturnType<typeof setTimeout>;
     const arm = () => {
       clearTimeout(watchdog);
       watchdog = setTimeout(() => quotes?.close(), 45_000);
       watchdog.unref();
     };
     arm();
     void invoke("extension.call", { method: "subscribeQuotes", input: { args: [source, symbols, retryNow] } }, controller.signal, event => {
       const e = event as { type: string; value: unknown; replay?: boolean };
       if (e.type === "quote") listener(e.value as Parameters<typeof listener>[0], e.replay);
       if (e.type === "verified") arm();
       if (e.type === "status") {
         const next = e.value as Parameters<typeof status>[0];
         if (next.state === "error" && !next.retryAttempt) clearTimeout(watchdog);
         else arm();
         status(next);
       }
     }).catch(() => {
       if (!controller.signal.aborted) status({ state: "error", code: "unavailable" });
     }).finally(() => clearTimeout(watchdog));
     return { close: () => { clearTimeout(watchdog); controller.abort(); } };
   },
 };
 return { client, plugin, close };
}
