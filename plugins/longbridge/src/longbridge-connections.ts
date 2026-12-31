import { originalAccount, verifyNewAccount, verifyReconnect } from "../../sdk/longbridge-binding";
import { AsyncLocalStorage } from "node:async_hooks";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { isRefreshableAssetSource } from "@/domain/asset-sources";
import { abortableSyncOperation, AssetReadError } from "../../sdk/asset-sync-diagnostics";
import type { AssetSourceRefresher, AssetSourceSummary, LongbridgeAuthorizationResult, LongbridgeCli, LongbridgeHoldingCandlestickReader, LongbridgeBenchmarkCandlestickReader, FormalSettlementCandleReader, FormalSettlementTradingCalendar } from "@/server/ports";
import { cliIdentity, sameAccount } from "./longbridge-cli-identity";
import { connectionReference, parseConnection, requireSourceConnection, type LongbridgeAccountIdentity, type LongbridgeConnection, type LongbridgeConnectionMode, type LongbridgeConnectionSource, type LongbridgeTransportStatus } from "../../sdk/longbridge-connection";
import { ServeLongbridgeHoldingCandlestickReader, ServeLongbridgeBenchmarkCandlestickReader, ServeLongbridgeFormalSettlementCandleReader } from "./longbridge";
import { ServeLongbridgeSourceRefresher } from "./longbridge-serve-assets";
import { LongbridgeServeMarketData } from "./longbridge-serve-market-data";
import { classifyLongbridgeServeError, LongbridgeServeError, LongbridgeServeQuoteHub, type LongbridgeServeErrorCode, type LongbridgeServeQuote, type LongbridgeServeStatus } from "./longbridge-serve-client";
import { LongbridgeTradingCalendar } from "./longbridge-trading-calendar";
import { readMarketCloses } from "./market-close";

const runFile = promisify(execFile);
interface ConnectionStore {
  listSources(): Promise<LongbridgeConnectionSource[]>;
  longbridgeAccount(sourceId: string, expected: LongbridgeConnectionSource): LongbridgeAccountIdentity | null;
  longbridgeTransport(sourceId: string): LongbridgeTransportStatus | null;
  recordLongbridgeTransport(reference: string, status: LongbridgeTransportStatus): void;
}
const label = (account: LongbridgeAccountIdentity) => `长桥账户 · ${account.accountChannel} · 尾号 ${account.memberId.slice(-4)}`;

export class LongbridgeConnections implements LongbridgeCli, AssetSourceRefresher {
  private loginPending = false;
  private quoteFeed: { account: LongbridgeAccountIdentity; hub: LongbridgeServeQuoteHub } | null = null;
  private cliMarket: { reference: string; reader: LongbridgeServeMarketData } | null = null;
  constructor(private readonly store: ConnectionStore) {}

  private binding(source: LongbridgeConnectionSource): LongbridgeConnection {
    const connection = requireSourceConnection(source);
    const pinned = this.store.longbridgeAccount(source.id, source);
    if (pinned) sameAccount(connection.account, pinned);
    return connection;
  }

  private async target(account: LongbridgeAccountIdentity, sourceId?: string) {
    const sources = await this.store.listSources();
    if (sourceId === undefined) return verifyNewAccount(sources, account, source => this.store.longbridgeAccount(source.id, source));
    const source = sources.find(source => source.id === sourceId);
    if (!source) throw new Error("长桥来源不存在");
    verifyReconnect(source, this.store.longbridgeAccount(source.id, source), account);
    return source.accountId;
  }

  async previewConnection(mode: LongbridgeConnectionMode, at: string, sourceId?: string): Promise<LongbridgeAuthorizationResult> {
    if (mode !== "cli") throw new Error("请使用长桥 CLI 连接原账户");
    const account = await cliIdentity(AbortSignal.timeout(45_000));
    const accountId = await this.target(account, sourceId);
    return this.revalidate({ credentials: connectionReference({ version: 1, mode, account, accountId }), observedAt: at });
  }

  async revalidate(input: { credentials: string; observedAt: string }): Promise<LongbridgeAuthorizationResult> {
    const connection = parseConnection(input.credentials);
    if (!connection) throw new Error("长桥连接预览已过期，请重新连接原账户");
    const account = await cliIdentity(AbortSignal.timeout(15_000));
    sameAccount(connection.account, account);
    const sources = await this.store.listSources();
    const existing = sources.find(source => source.kind === "longbridge" && source.accountId === connection.accountId);
    if (existing) verifyReconnect(existing, this.store.longbridgeAccount(existing.id, existing), account);
    else if (connection.accountId !== verifyNewAccount(sources, account, source => this.store.longbridgeAccount(source.id, source))) {
      throw new Error("长桥账户绑定已改变");
    }
    const credentials = connectionReference(connection);
    const snapshot = await this.read(credentials, () => this.assets(credentials, connection).readSnapshot(input.observedAt));
    return { credentials, permissions: ["account", "positions", "market-data"],
      account: { id: connection.accountId, label: label(connection.account) }, snapshot };
  }

  private assets(reference: string, connection: LongbridgeConnection) {
    return new ServeLongbridgeSourceRefresher({ credentialReference: () => reference, accountIdentity: () => connection.account });
  }

  private async check(connection: LongbridgeConnection, signal: AbortSignal) {
    try { sameAccount(connection.account, await cliIdentity(signal)); }
    catch (error) { this.closeCliMarket(); throw error; }
  }

  private async read<T>(reference: string, operation: () => Promise<T>) {
    try {
      const result = await operation();
      this.store.recordLongbridgeTransport(reference, { transport: "cli", at: new Date().toISOString() });
      return result;
    } catch (error) { throw new AssetReadError("cli", error); }
  }

  private async readMarket<T>(source: LongbridgeConnectionSource, operation: (signal: AbortSignal) => Promise<T>, timeoutMs: number) {
    const connection = this.binding(source);
    const signal = AbortSignal.timeout(timeoutMs);
    return this.read(source.credentialReference!, async () => {
      await this.check(connection, signal);
      const value = await abortableSyncOperation(signal, () => operation(signal));
      await this.check(connection, signal);
      return value;
    });
  }

  async refresh(input: Parameters<AssetSourceRefresher["refresh"]>[0]) {
    if (input.credentials !== input.source.credentialReference) throw new Error("长桥来源绑定已改变");
    const bound = this.binding(input.source);
    return this.read(input.credentials, () => this.assets(input.credentials, bound).refresh(input));
  }

  private async firstSource() {
    const account = await cliIdentity(AbortSignal.timeout(15_000));
    const source = (await this.store.listSources()).find(candidate => {
      if (candidate.kind !== "longbridge" || !isRefreshableAssetSource(candidate) || candidate.bindingInvalid) return false;
      const connection = parseConnection(candidate.credentialReference);
      if (!connection || connection.accountId !== candidate.accountId || connection.account.memberId !== account.memberId ||
          connection.account.accountChannel !== account.accountChannel) return false;
      const pinned = this.store.longbridgeAccount(candidate.id, candidate);
      return !pinned || (pinned.memberId === account.memberId && pinned.accountChannel === account.accountChannel);
    });
    if (!source) throw new Error("请使用长桥 CLI 连接原账户");
    return source;
  }

  private closeCliMarket() {
    const current = this.cliMarket;
    this.cliMarket = null;
    if (current) void current.reader.close();
  }

  private async market<T>(source: LongbridgeConnectionSource, operation: (reader: LongbridgeServeMarketData) => Promise<T>) {
    const reference = source.credentialReference!;
    if (this.cliMarket?.reference !== reference) this.closeCliMarket();
    return this.readMarket(source, async signal => {
      if (this.cliMarket?.reference !== reference) this.closeCliMarket();
      const current = this.cliMarket ??= { reference, reader: new LongbridgeServeMarketData(undefined, 60_000) };
      const close = () => { void current.reader.close(); };
      signal.addEventListener("abort", close, { once: true });
      try { signal.throwIfAborted(); return await operation(current.reader); }
      finally { signal.removeEventListener("abort", close); }
    }, 25_000);
  }

  readonly holdingCandlesticks: LongbridgeHoldingCandlestickReader = {
    readCandlesticks: input => this.market(input.source, reader => new ServeLongbridgeHoldingCandlestickReader({
      credentialReference: () => input.source.credentialReference!,
      readCandlesticks: reader.readCandlesticks.bind(reader), readFiveDayTrend: reader.readFiveDayTrend.bind(reader),
    }).readCandlesticks(input)),
    readFiveDayTrend: input => this.market(input.source, reader => new ServeLongbridgeHoldingCandlestickReader({
      credentialReference: () => input.source.credentialReference!,
      readCandlesticks: reader.readCandlesticks.bind(reader), readFiveDayTrend: reader.readFiveDayTrend.bind(reader),
    }).readFiveDayTrend(input)),
  };
  readonly settlementCandles: FormalSettlementCandleReader = {
    readDailyCandles: input => this.market(input.source, reader => new ServeLongbridgeFormalSettlementCandleReader({
      credentialReference: () => input.source.credentialReference!, readDailyCandles: reader.readDailyCandles.bind(reader),
    }).readDailyCandles(input)),
  };
  readonly benchmarkCandlesticks: LongbridgeBenchmarkCandlestickReader = {
    readDailyCandlesticks: async input => this.market(await this.firstSource(), reader => new ServeLongbridgeBenchmarkCandlestickReader(reader).readDailyCandlesticks(input)),
  };
  readonly tradingCalendar: FormalSettlementTradingCalendar = {
    readTradingDays: async input => {
      const source = await this.firstSource();
      return this.readMarket(source, () => new LongbridgeTradingCalendar().readTradingDays(input), 60_000);
    },
  };

  async readDailyAsset(source: AssetSourceSummary, account: LongbridgeAccountIdentity, days: string[], signal: AbortSignal) {
    const bound = this.binding(source);
    sameAccount(account, bound.account);
    await this.check(bound, signal);
    const rows = await readMarketCloses(days, signal);
    await this.check(bound, signal);
    return rows;
  }

  // 一个 CLI 只有一个当前身份。切换登录后先清掉旧进程和缓存，不能让新账户接收旧报价。
  private async verifyQuoteAccount(expected: LongbridgeAccountIdentity, signal: AbortSignal) {
    const actual = await cliIdentity(signal);
    signal.throwIfAborted();
    const feed = this.quoteFeed;
    if (feed && (feed.account.memberId !== actual.memberId || feed.account.accountChannel !== actual.accountChannel)) {
      this.quoteFeed = null;
      feed.hub.invalidate();
    }
    try { sameAccount(expected, actual); }
    catch { throw new LongbridgeServeError("authentication-required"); }
  }

  /** 页面各自核验来源绑定，只有已验证的同一 CLI 账户共享订阅和行情缓存。 */
  subscribeQuotes(
    source: AssetSourceSummary, symbols: string[], listener: (quote: LongbridgeServeQuote, replay?: boolean) => void,
    status: (value: LongbridgeServeStatus) => void, retryNow = false, verified?: () => void,
  ) {
    const bound = this.binding(source);
    const controller = new AbortController();
    let subscription: { close(): void } | undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const close = () => {
      controller.abort();
      clearTimeout(timer);
      subscription?.close();
      subscription = undefined;
    };
    const fail = (code: LongbridgeServeErrorCode) => {
      if (controller.signal.aborted) return;
      close();
      status({ state: "error", code });
    };
    const join = () => {
      const account = bound.account;
      const feed = this.quoteFeed ??= {
        account,
        // 包括断线重连。新 serve 初始化后再次核验，核验完成前不发订阅、不转发推送。
        hub: new LongbridgeServeQuoteHub(undefined, () => this.verifyQuoteAccount(account, AbortSignal.timeout(15_000))),
      };
      sameAccount(feed.account, account);
      const sub = feed.hub.subscribe(symbols, listener, AsyncLocalStorage.bind((value: LongbridgeServeStatus) => {
        if (controller.signal.aborted) return;
        if (value.state === "error" && value.code !== "unavailable") return fail(value.code);
        if (value.state === "ready") this.store.recordLongbridgeTransport(source.credentialReference!, { transport: "cli", at: new Date().toISOString() });
        status(value);
      }), retryNow);
      subscription = { close: () => {
        sub.close();
        if (this.quoteFeed === feed && !feed.hub.hasSubscribers) this.quoteFeed = null;
      } };
    };
    const cycle = async () => {
      try {
        if (!subscription) await this.verifyQuoteAccount(bound.account, AbortSignal.any([controller.signal, AbortSignal.timeout(15_000)]));
        const found = (await this.store.listSources()).find(item => item.id === source.id);
        if (controller.signal.aborted) return;
        if (!found || found.bindingInvalid || found.kind !== "longbridge" || found.accountId !== bound.accountId ||
            found.lifecycle === "disconnected" || found.credentialReference !== source.credentialReference) {
          return fail("authentication-required");
        }
        try { this.binding(found); } catch { return fail("authentication-required"); }
        if (!subscription) join();
        else verified?.();
        timer = setTimeout(() => { void cycle(); }, 15_000);
      } catch (error) {
        fail(classifyLongbridgeServeError(error).code);
      }
    };
    status({ state: "connecting" });
    void cycle();
    return { close };
  }

  private async statusSource(sourceId?: string) {
    const source = sourceId ? (await this.store.listSources()).find(source => source.id === sourceId && source.kind === "longbridge") : undefined;
    if (sourceId && !source) throw new Error("长桥来源不存在");
    return source;
  }

  private async cliConnectionStatus(source?: LongbridgeConnectionSource) {
    const pinned = source ? this.store.longbridgeAccount(source.id, source) : null;
    if (source) originalAccount(source, pinned);
    const cli = await this.cliStatus();
    let matches = !source;
    if (source && cli.account) {
      try { verifyReconnect(source, pinned, cli.account); matches = true; }
      catch { matches = false; }
    }
    return { installed: cli.installed, version: cli.version, authorized: cli.account !== null,
      account: cli.account ? label(cli.account) : null, matches, error: cli.error };
  }

  async checkCli(sourceId?: string) {
    return this.cliConnectionStatus(await this.statusSource(sourceId));
  }

  async status(sourceId?: string) {
    const source = await this.statusSource(sourceId);
    const cli = await this.cliConnectionStatus(source);
    const bound = source && isRefreshableAssetSource(source) ? parseConnection(source.credentialReference) : null;
    const last = source && bound ? this.store.longbridgeTransport(source.id) : null;
    return { mode: "cli" as const, account: bound ? label(bound.account) : null, cli,
      lastUsed: last?.transport === "cli" ? { transport: last.transport, at: last.at } : null };
  }

  private async cliStatus() {
    const command = process.env.LONGBRIDGE_SERVE_BIN ?? "longbridge";
    let version: string;
    try { version = (await runFile(command, ["--version"], { timeout: 5000, maxBuffer: 65536 })).stdout.trim().slice(0, 100); }
    catch { return { installed: false, version: null, account: null, error: "未检测到 Longbridge CLI，请在运行 KanBan 的机器上安装" }; }
    try { return { installed: true, version, account: await cliIdentity(AbortSignal.timeout(15_000)), error: null }; }
    catch { return { installed: true, version, account: null, error: "CLI 未登录或授权检查失败，请登录后重新检测" }; }
  }

  async loginCli(code: string) {
    if (this.loginPending) throw new Error("CLI 正在登录，请稍后重新检测");
    if (!code.trim() || code.length > 4096 || /\s/.test(code)) throw new Error("请输入长桥一次性授权码");
    this.loginPending = true;
    try {
      const status = await this.cliStatus();
      if (!status.installed) throw new Error(status.error!);
      if (status.account) throw new Error("CLI 已登录，请直接连接此账户");
      await runFile(process.env.LONGBRIDGE_SERVE_BIN ?? "longbridge", ["auth", "login", "--auth-code", code, "--format", "json"],
        { timeout: 60_000, maxBuffer: 1_048_576 }).catch(() => { throw new Error("CLI 登录失败，请重新获取授权码"); });
    } finally { this.loginPending = false; }
  }
}
