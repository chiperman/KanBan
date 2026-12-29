import { isLongbridgeUsOptionSymbol, longbridgePriceRefreshSymbols } from "@/domain/longbridge-symbols";
import { longbridgeQuotePrice, longbridgeQuoteTime } from "@/domain/longbridge-realtime";
import { requireSourceConnection, type LongbridgeAccountIdentity } from "../../sdk/longbridge-connection";
import type { LongbridgeQuote } from "./longbridge-market-types";
import { mapLongbridgeSnapshot, snapshotRetainingMissingQuotes, snapshotWithQuotes } from "./longbridge";
import { LongbridgeServeClient } from "./longbridge-serve-client";
import { cliIdentity, sameAccount } from "./longbridge-cli-identity";
import type { AssetSnapshot, AssetSourceRefresher, AssetSourceRefreshResult } from "@/server/ports";

type Serve = Pick<LongbridgeServeClient, "call" | "close">;
interface Binding { credentialReference(): string; accountIdentity(): LongbridgeAccountIdentity }
type RefreshInput = Parameters<AssetSourceRefresher["refresh"]>[0];

function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("长桥 CLI 资产响应格式无效");
  return value as Record<string, unknown>;
}

function text(value: unknown): string {
  if (typeof value !== "string" || !value.trim()) throw new Error("长桥 CLI 资产字段缺失");
  return value;
}

function list(value: unknown): unknown[] {
  if (!Array.isArray(value)) throw new Error("长桥 CLI 资产列表缺失");
  return value;
}

function positions(value: unknown, field: "stock_info" | "fund_info", identity: LongbridgeAccountIdentity): Record<string, unknown>[] {
  return list(record(value).list).flatMap((entry) => {
    const channel = record(entry);
    if (channel.account_channel !== identity.accountChannel) throw new Error("长桥 CLI 持仓账户不一致");
    return list(channel[field]).map((item) => {
      const position = record(item);
      text(position.symbol);
      text(position.currency);
      text(position.quantity ?? position.holding_units);
      return position;
    });
  });
}

function quoteTimestamp(value: unknown): number | string {
  if ((typeof value !== "number" && typeof value !== "string") || longbridgeQuoteTime(value) === null) {
    throw new Error("长桥 CLI 行情时间格式无效");
  }
  return value;
}

function quote(value: unknown): LongbridgeQuote {
  const raw = record(value);
  const extended = (value: unknown) => {
    if (value === null || value === undefined) return null;
    const data = record(value);
    return { lastDone: text(data.last_done), timestamp: quoteTimestamp(data.timestamp) };
  };
  return {
    symbol: text(raw.symbol), lastDone: text(raw.last_done), prevClose: longbridgeQuotePrice(raw.prev_close),
    timestamp: quoteTimestamp(raw.timestamp),
    tradeStatus: raw.trade_status === "Normal" ? "NORMAL" : typeof raw.trade_status === "string" ? raw.trade_status : undefined,
    delivery: "unknown",
    preMarketQuote: extended(raw.pre_market_quote), postMarketQuote: extended(raw.post_market_quote), overnightQuote: extended(raw.overnight_quote),
  };
}

/** 所有资产读取使用 CLI serve；失败由同步协调器保留上次快照。 */
export class ServeLongbridgeSourceRefresher implements AssetSourceRefresher {
  constructor(
    private readonly binding: Binding,
    private readonly createClient: () => Serve = () => new LongbridgeServeClient(),
    private readonly readCliIdentity = cliIdentity,
  ) {}

  async refresh(input: RefreshInput): Promise<AssetSourceRefreshResult> {
    const bound = requireSourceConnection(input.source, input.credentials);
    sameAccount(bound.account, this.binding.accountIdentity());
    if (input.credentials !== this.binding.credentialReference()) {
      throw new Error("长桥来源绑定已改变，请重新连接原账户");
    }
    input.signal.throwIfAborted();
    return this.readServe({ ...input, previousSnapshot: input.source.snapshot });
  }

  async readSnapshot(attemptedAt: string, signal = AbortSignal.timeout(40_000)): Promise<AssetSnapshot> {
    return (await this.readServe({ attemptedAt, signal })).snapshot;
  }

  private async readServe(input: Pick<RefreshInput, "attemptedAt" | "signal"> & {
    mode?: RefreshInput["mode"];
    previousSnapshot?: AssetSnapshot;
  }): Promise<AssetSourceRefreshResult> {
    // 限制整次读取时间；超时/取消必须回收本次创建的子进程。
    const signal = AbortSignal.any([input.signal, AbortSignal.timeout(40_000)]);
    const client = this.createClient();
    const close = () => { void client.close(); };
    signal.addEventListener("abort", close, { once: true });
    const call = async (method: string, params: Record<string, unknown> = {}) => {
      signal.throwIfAborted();
      const value = await client.call(method, params);
      signal.throwIfAborted();
      return value;
    };
    try {
      const identity = this.binding.accountIdentity();
      sameAccount(identity, await this.readCliIdentity(signal));
      let snapshot;
      if (input.mode === "prices") {
        if (!input.previousSnapshot) throw new Error("长桥价格刷新缺少原快照");
        const symbols = longbridgePriceRefreshSymbols(input.previousSnapshot.holdings);
        const quotes = symbols.length ? list(await call("quote.quote", { symbols })).map(quote) : [];
        snapshot = snapshotWithQuotes(input.previousSnapshot, quotes, input.attemptedAt);
      } else {
        // 首个请求等待 initialize 完成，再并发读取其余只读接口。
        const accounts = list(await call("trade.account_balance", { currency: "USD" }));
        if (accounts.length !== 1) throw new Error("长桥 CLI 账户总额缺失或不唯一");
        const account = record(accounts[0]);
        // 余额行的身份字段可选。若有返回，空仓时也必须核对。
        const member = account.member_id;
        if (member != null && member !== identity.memberId &&
            !(typeof member === "number" && Number.isSafeInteger(member) && String(member) === identity.memberId)) {
          throw new Error("长桥 CLI 余额账户不一致");
        }
        if (account.account_channel != null && account.account_channel !== identity.accountChannel) {
          throw new Error("长桥 CLI 余额账户不一致");
        }
        if (account.currency !== "USD") throw new Error("长桥 CLI 账户币种不匹配");
        text(account.net_assets);
        text(account.total_cash);
        list(account.cash_infos);
        const [stockPage, fundPage, rates] = await Promise.all([
          call("trade.stock_positions"), call("trade.fund_positions"),
          call("api.get", { path: "/v1/asset/exchange_rates" }),
        ]);
        const stocks = positions(stockPage, "stock_info", identity);
        positions(fundPage, "fund_info", identity);
        const exchanges = list(record(rates).exchanges);
        if (!exchanges.length) throw new Error("长桥 CLI 官方汇率缺失");
        const symbols = [...new Set(stocks.map((item) => text(item.symbol)).filter((symbol) => !isLongbridgeUsOptionSymbol(symbol)))];
        const quotes = symbols.length ? list(await call("quote.quote", { symbols })).map(quote) : [];
        snapshot = mapLongbridgeSnapshot({
          accountPages: [{ list: accounts }], positionPages: [stockPage, fundPage],
          quotes, exchangeRates: exchanges, syncedAt: input.attemptedAt,
        });
        if (input.previousSnapshot) snapshot = snapshotRetainingMissingQuotes(snapshot, input.previousSnapshot);
      }
      // CLI 在读取期间若发生账户切换，丢弃整次结果。
      sameAccount(identity, await this.readCliIdentity(signal));
      signal.throwIfAborted();
      return { snapshot };
    } finally {
      signal.removeEventListener("abort", close);
      await client.close();
    }
  }
}
