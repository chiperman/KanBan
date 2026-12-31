import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { randomUUID } from "node:crypto";
import { createInterface } from "node:readline";
import { AssetReadError } from "../../sdk/asset-sync-diagnostics";

import { latestLongbridgeSessionQuote, longbridgeQuotePeriod, mergeLongbridgeQuote, parseLongbridgeRealtimeQuote, type LongbridgeRealtimeQuote } from "@/domain/longbridge-realtime";
import { isRecord } from "@/shared/guards";

export type LongbridgeServeQuote = LongbridgeRealtimeQuote;

interface JsonRpcResponse {
  jsonrpc?: string;
  id?: string | number;
  result?: unknown;
  error?: { code?: number; message?: string };
}

interface JsonRpcNotification {
  jsonrpc?: string;
  method?: string;
  params?: unknown;
}

type QuoteListener = (quote: LongbridgeServeQuote, replay?: boolean) => void;

export type LongbridgeServeErrorCode =
  | "authentication-required"
  | "cli-unavailable"
  | "unavailable";

export type LongbridgeServeStatus =
  | { state: "connecting" }
  | { state: "ready" }
  | { state: "error"; code: LongbridgeServeErrorCode; retryAttempt?: number };

export class LongbridgeServeError extends Error {
  readonly code: LongbridgeServeErrorCode;

  constructor(code: LongbridgeServeErrorCode, cause?: unknown) {
    super(code === "authentication-required"
      ? "未检测到长桥 CLI 登录状态"
      : code === "cli-unavailable"
        ? "未找到长桥 CLI"
        : "长桥实时行情暂时不可用");
    this.name = "LongbridgeServeError";
    this.code = code;
    this.cause = cause;
  }
}

function rawErrorMessage(error: unknown): string {
  // execFile 的 message 包含命令名 auth status，不能据此把超时判成授权错误。
  if (isRecord(error) && typeof error.stderr === "string") return error.stderr;
  if (error instanceof Error) return error.message;
  if (typeof error === "string") return error;
  return "";
}

function isErrno(error: unknown, code: string): boolean {
  return isRecord(error) && error.code === code;
}

export function classifyLongbridgeServeError(
  error: unknown,
): LongbridgeServeError {
  if (error instanceof LongbridgeServeError) return error;
  const message = rawErrorMessage(error).toLowerCase();
  if (isErrno(error, "ENOENT")) {
    return new LongbridgeServeError("cli-unavailable", error);
  }
  if (
    /auth|unauthor|credential|login|logged in|token|permission|认证|授权|登录|凭证/.test(
      message,
    )
  ) {
    return new LongbridgeServeError("authentication-required", error);
  }
  return new LongbridgeServeError("unavailable", error);
}

const WRITE_METHODS = new Set([
  "trade.submit_order",
  "trade.cancel_order",
  "trade.replace_order",
]);

function snapshotQuote(value: unknown): LongbridgeServeQuote | null {
  if (!isRecord(value)) return null;
  const regular = parseLongbridgeRealtimeQuote(value);
  const candidates: LongbridgeServeQuote[] = [];
  if (regular) candidates.push({ ...regular, trade_session: regular.trade_session ?? "Intraday" });
  for (const [field, session] of [["pre_market_quote", "Pre"], ["post_market_quote", "Post"], ["overnight_quote", "Overnight"]]) {
    const extended = value[field];
    if (!isRecord(extended)) continue;
    const candidate = parseLongbridgeRealtimeQuote({ ...extended, symbol: value.symbol, trade_session: session, trade_status: value.trade_status });
    if (candidate) candidates.push(candidate);
  }
  const latest = latestLongbridgeSessionQuote(candidates);
  if (!latest) return regular;
  return latest.ambiguous ? { ...latest.quote, trade_session: "unknown" } : latest.quote;
}

function quoteList(value: unknown): LongbridgeServeQuote[] {
  if (Array.isArray(value)) return value.flatMap((item) => {
    const quote = snapshotQuote(item);
    return quote ? [quote] : [];
  });
  if (!isRecord(value)) return [];
  const quotes = value.quotes;
  return Array.isArray(quotes) ? quoteList(quotes) : [];
}

export interface LongbridgeServeClientOptions {
  command?: string;
  requestTimeoutMs?: number;
  spawnProcess?: (command: string) => ChildProcessWithoutNullStreams;
}

/** 长桥 serve 的最小 JSON-RPC 客户端，只允许只读接口和行情订阅。 */
export class LongbridgeServeClient {
  private process: ChildProcessWithoutNullStreams | null = null;
  private lineReader: ReturnType<typeof createInterface> | null = null;
  private nextId = 1;
  private readonly pending = new Map<string | number, {
    resolve: (value: unknown) => void;
    reject: (error: unknown) => void;
    timer: ReturnType<typeof setTimeout>;
    method: string;
  }>();
  private readonly listeners = new Set<QuoteListener>();
  private readonly disconnectListeners = new Set<(error: unknown) => void>();
  private startPromise: Promise<void> | null = null;
  private readonly command: string;
  private readonly requestTimeoutMs: number;
  private readonly spawnProcess: (command: string) => ChildProcessWithoutNullStreams;

  constructor(options: LongbridgeServeClientOptions = {}) {
    this.command = options.command ?? process.env.LONGBRIDGE_SERVE_BIN ?? "longbridge";
    this.requestTimeoutMs = options.requestTimeoutMs ?? 15_000;
    this.spawnProcess = options.spawnProcess ?? ((command) => spawn(
      command,
      ["serve", "--format", "json"],
      { stdio: ["pipe", "pipe", "pipe"] },
    ));
  }

  onQuote(listener: QuoteListener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  onDisconnect(listener: (error: unknown) => void): () => void {
    this.disconnectListeners.add(listener);
    return () => this.disconnectListeners.delete(listener);
  }

  async call(method: string, params: Record<string, unknown> = {}): Promise<unknown> {
    if (WRITE_METHODS.has(method)) {
      throw new Error("长桥 serve 只读客户端禁止调用：" + method);
    }
    await this.start();
    if (!this.process) throw new Error("长桥 serve 进程已关闭");
    const id = this.nextId++;
    const request = JSON.stringify({ jsonrpc: "2.0", id, method, params });
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new AssetReadError("cli", new DOMException("长桥 serve 请求超时", "TimeoutError"), method));
      }, this.requestTimeoutMs);
      this.pending.set(id, { resolve, reject, timer, method });
      try {
        this.process?.stdin.write(request + "\n");
      } catch (error) {
        clearTimeout(timer);
        this.pending.delete(id);
        reject(error);
      }
    });
  }

  async subscribe(symbols: string[]): Promise<LongbridgeServeQuote[]> {
    const uniqueSymbols = [...new Set(symbols.map((symbol) => symbol.trim()).filter(Boolean))];
    if (uniqueSymbols.length === 0) return [];
    const result = await this.call("quote.subscribe", { symbols: uniqueSymbols });
    if (isRecord(result) && !Array.isArray(result.quotes)) return this.quotes(uniqueSymbols);
    return quoteList(result);
  }

  async quotes(symbols: string[]): Promise<LongbridgeServeQuote[]> {
    return quoteList(await this.call("quote.quote", { symbols }));
  }

  async close(): Promise<void> {
    const process = this.process;
    this.process = null;
    this.lineReader?.close();
    this.lineReader = null;
    this.startPromise = null;
    for (const [id, pending] of this.pending) {
      clearTimeout(pending.timer);
      pending.reject(new Error("长桥 serve 进程已关闭"));
      this.pending.delete(id);
    }
    if (process && !process.killed) process.kill();
  }

  async start(): Promise<void> {
    if (this.startPromise) return this.startPromise;
    if (this.process) return;
    const starting = this.initialize();
    this.startPromise = starting;
    try { await starting; }
    finally { if (this.startPromise === starting) this.startPromise = null; }
  }

  private initialize(): Promise<void> {
    return new Promise((resolve, reject) => {
      let child: ChildProcessWithoutNullStreams;
      try {
        child = this.spawnProcess(this.command);
      } catch (error) {
        reject(error);
        return;
      }
      this.process = child;
      const reader = createInterface({ input: child.stdout });
      this.lineReader = reader;
      reader.on("line", (line) => {
        if (this.process === child) this.handleLine(line);
      });
      const disconnected = (error: unknown) => {
        // Old child events may arrive after an intentional close/restart.
        if (this.process !== child) return;
        this.process = null;
        reader.close();
        if (this.lineReader === reader) this.lineReader = null;
        this.failPending(error);
        reject(error);
        if (!child.killed) child.kill();
        for (const listener of this.disconnectListeners) listener(error);
      };
      child.once("error", disconnected);
      child.stdin.on("error", disconnected);
      child.once("exit", (code, signal) => {
        disconnected(Object.assign(new Error("长桥 serve 进程退出（" + (signal ?? code ?? "unknown") + "）"), { code: "EPIPE" }));
      });
      void this.callInternal("initialize", {}).then(
        () => {
          if (this.process === child) resolve();
          else reject(new Error("长桥 serve 进程已关闭"));
        },
        (error) => {
          disconnected(error);
          reject(error);
        },
      );
    });
  }

  private callInternal(method: string, params: Record<string, unknown>): Promise<unknown> {
    const id = randomUUID();
    const request = JSON.stringify({ jsonrpc: "2.0", id, method, params });
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new AssetReadError("cli", new DOMException("长桥 serve 请求超时", "TimeoutError"), method));
      }, this.requestTimeoutMs);
      this.pending.set(id, { resolve, reject, timer, method });
      this.process?.stdin.write(request + "\n");
    });
  }

  private handleLine(line: string): void {
    let value: unknown;
    try {
      value = JSON.parse(line);
    } catch {
      return;
    }
    if (!isRecord(value)) return;
    const notification = value as JsonRpcNotification;
    if (notification.method === "quote.updated") {
      const quote = parseLongbridgeRealtimeQuote(notification.params);
      if (quote) for (const listener of this.listeners) listener(quote);
      return;
    }
    const response = value as JsonRpcResponse;
    if (response.id === undefined) return;
    const pending = this.pending.get(response.id);
    if (!pending) return;
    this.pending.delete(response.id);
    clearTimeout(pending.timer);
    if (response.error) {
      pending.reject(new AssetReadError("cli", Object.assign(new Error(response.error.message ?? "长桥 serve 请求失败"), {
        code: response.error.code,
      }), pending.method));
    } else {
      pending.resolve(response.result);
    }
  }

  private failPending(error: unknown): void {
    for (const [id, pending] of this.pending) {
      clearTimeout(pending.timer);
      pending.reject(new AssetReadError("cli", error, pending.method));
      this.pending.delete(id);
    }
  }
}

export interface LongbridgeServeQuoteSubscription {
  close(): void;
}

type StatusListener = (status: LongbridgeServeStatus) => void;

export class LongbridgeServeQuoteHub {
  private readonly subscribers = new Map<string, {
    symbols: Set<string>;
    listener: QuoteListener;
    statusListener?: StatusListener;
    ready: boolean;
  }>();
  private subscribedSymbols = new Set<string>();
  private subscribePromise: Promise<void> | null = null;

  private readonly latest = new Map<string, LongbridgeServeQuote>();
  private readonly referenceAttempts = new Map<string, { period: string; at: number }>();
  private readonly referenceQueue = new Set<string>();
  private refreshingReferences = false;
  private referenceTimer: ReturnType<typeof setTimeout> | null = null;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private reconnectAttempt = 0;
  private generation = 0;
  private verificationTimer?: ReturnType<typeof setTimeout>;
  private verified = false;

  constructor(
    private readonly client = new LongbridgeServeClient(),
    private readonly verifySession?: () => Promise<void>,
  ) {
    this.client.onQuote(quote => { if (this.verified) this.receive(quote, true); });
    this.client.onDisconnect((error) => this.connectionFailed(error));
  }

  get hasSubscribers(): boolean { return this.subscribers.size > 0; }

  private activeSymbols(): Set<string> {
    return new Set([...this.subscribers.values()].flatMap(subscriber => [...subscriber.symbols]));
  }

  private broadcast(status: LongbridgeServeStatus): void {
    for (const subscriber of this.subscribers.values()) subscriber.statusListener?.(status);
  }

  invalidate(): void {
    this.stop();
    this.broadcast({ state: "error", code: "authentication-required" });
    this.subscribers.clear();
  }

  private connectionFailed(error: unknown): void {
    if (this.subscribers.size === 0 || this.reconnectTimer !== null) return;
    this.resetSession();
    for (const subscriber of this.subscribers.values()) subscriber.ready = false;
    const code = classifyLongbridgeServeError(error).code;
    // 只有共享行情进程仍负责恢复时才携带次数，避免网页同时拆掉订阅。
    const retryAttempt = code === "unavailable" ? ++this.reconnectAttempt : undefined;
    this.broadcast({ state: "error", code, retryAttempt });
    // Missing CLI / expired authorization need an explicit user retry.
    if (code !== "unavailable" || !this.hasSubscribers) return;
    const delay = Math.min(1_000 * 2 ** (this.reconnectAttempt - 1), 30_000);
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      if (this.subscribers.size > 0) void this.sync();
    }, delay);
    this.reconnectTimer.unref();
  }

  private stop(): void {
    this.reconnectAttempt = 0;
    this.resetSession();
  }

  private resetSession(): void {
    this.generation++;
    clearTimeout(this.verificationTimer);
    this.verified = false;
    this.subscribePromise = null;
    if (this.reconnectTimer !== null) clearTimeout(this.reconnectTimer);
    if (this.referenceTimer !== null) clearTimeout(this.referenceTimer);
    this.reconnectTimer = null;
    this.referenceTimer = null;
    this.refreshingReferences = false;
    this.subscribedSymbols.clear();
    this.referenceQueue.clear();
    this.referenceAttempts.clear();
    this.latest.clear();
    void this.client.close();
  }

  // 每个活跃 serve 只维护一个身份检查周期，独立于最先打开的页面。
  private async verify(generation: number): Promise<void> {
    // initialize 只读取当前 serve 的方法列表。复核共享进程的响应能力，
    // 不依赖是否开市，也不额外请求证券或账户数据。
    if (this.verified) await this.client.call("initialize");
    if (generation !== this.generation) return;
    await this.verifySession?.();
    if (generation !== this.generation) return;
    this.verificationTimer = setTimeout(() => {
      void this.verify(generation).catch(error => {
        if (generation === this.generation) this.connectionFailed(error);
      });
    }, 15_000);
    this.verificationTimer.unref();
  }

  private receive(incoming: LongbridgeServeQuote, pushed = false): void {
    if (![...this.subscribers.values()].some(s => s.symbols.has(incoming.symbol))) return;
    const quote = mergeLongbridgeQuote(this.latest.get(incoming.symbol), incoming, pushed ? "push" : "snapshot");
    if (!quote) return;
    this.latest.set(quote.symbol, quote);
    for (const subscriber of this.subscribers.values()) {
      if (subscriber.symbols.has(quote.symbol)) subscriber.listener(quote);
    }
    if (pushed && quote.prev_close === undefined) {
      const period = longbridgeQuotePeriod(quote);
      const attempt = this.referenceAttempts.get(quote.symbol);
      if (!attempt || attempt.period !== period || Date.now() - attempt.at >= 30_000) {
        this.referenceAttempts.set(quote.symbol, { period, at: Date.now() });
        this.referenceQueue.add(quote.symbol);
        if (!this.refreshingReferences) {
          this.refreshingReferences = true;
          this.referenceTimer = setTimeout(() => {
            this.referenceTimer = null;
            void this.refreshReferences();
          }, 100);
        }
      }
    }
  }

  private async refreshReferences(): Promise<void> {
    const generation = this.generation;
    try {
      // Batch and serialize session changes across symbols; never query on every tick.
      while (this.referenceQueue.size > 0 && generation === this.generation) {
        const active = this.activeSymbols();
        const symbols = [...this.referenceQueue].filter(symbol => active.has(symbol));
        this.referenceQueue.clear();
        if (symbols.length === 0) break;
        try {
          if (this.subscribePromise) await this.subscribePromise;
          if (generation !== this.generation) break;
          const quotes = await this.client.quotes(symbols);
          if (generation === this.generation) for (const quote of quotes) this.receive(quote);
        } catch {
          // Keep streaming prices; missing references remain unknown until a later tick retries.
        }
      }
    } finally { if (generation === this.generation) this.refreshingReferences = false; }
  }

  subscribe(
    symbols: string[],
    listener: QuoteListener,
    statusListener?: StatusListener,
    retryNow = false,
  ): LongbridgeServeQuoteSubscription {
    const id = randomUUID();
    const normalizedSymbols = new Set(
      symbols.map((symbol) => symbol.trim()).filter(Boolean),
    );
    this.subscribers.set(id, {
      symbols: normalizedSymbols,
      listener,
      statusListener,
      ready: false,
    });
    for (const symbol of normalizedSymbols) {
      const quote = this.latest.get(symbol);
      if (quote) listener(quote, true);
    }
    // 多个标签页共用一个进程。手动重试只提前当前等待，已有的在途请求由 sync 合并。
    if (retryNow && this.reconnectTimer !== null) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    statusListener?.(!retryNow && this.reconnectTimer !== null
      ? { state: "error", code: "unavailable", retryAttempt: this.reconnectAttempt }
      : { state: "connecting" });
    this.sync();
    return {
      close: () => {
        if (!this.subscribers.delete(id)) return;
        if (!this.hasSubscribers) this.stop();
        else this.sync();
      },
    };
  }

  // 串行收敛到仍有订阅者的并集。每次 RPC 返回后重新计算，处理在途加入和退出。
  private sync(): void {
    if (this.subscribePromise || this.reconnectTimer !== null) return;
    const generation = this.generation;
    const syncing = Promise.resolve().then(async () => {
      if (generation !== this.generation) return;
      if (!this.verified) {
        await this.client.start();
        if (generation !== this.generation) return;
        await this.verify(generation);
        if (generation !== this.generation) return;
        this.verified = true;
      }
      while (generation === this.generation && this.hasSubscribers) {
        const active = this.activeSymbols();
        const pending = [...active].filter(symbol => !this.subscribedSymbols.has(symbol));
        if (pending.length) {
          const quotes = await this.client.subscribe(pending);
          if (generation !== this.generation) return;
          for (const symbol of pending) this.subscribedSymbols.add(symbol);
          for (const quote of quotes) this.receive(quote);
          continue;
        }
        const unused = [...this.subscribedSymbols].filter(symbol => !active.has(symbol));
        if (!unused.length) break;
        await this.client.call("quote.unsubscribe", { symbols: unused });
        if (generation !== this.generation) return;
        for (const symbol of unused) {
          this.subscribedSymbols.delete(symbol);
          this.latest.delete(symbol);
          this.referenceAttempts.delete(symbol);
          this.referenceQueue.delete(symbol);
        }
      }
    }).catch(error => {
      if (generation === this.generation) this.connectionFailed(error);
    }).finally(() => {
      if (this.subscribePromise !== syncing) return;
      this.subscribePromise = null;
      const active = this.activeSymbols();
      if (active.size !== this.subscribedSymbols.size || [...active].some(s => !this.subscribedSymbols.has(s))) {
        this.sync();
        return;
      }
      this.reconnectAttempt = 0;
      for (const subscriber of this.subscribers.values()) {
        if (subscriber.ready) continue;
        subscriber.ready = true;
        subscriber.statusListener?.({ state: "ready" });
      }
    });
    this.subscribePromise = syncing;
  }
}
