import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { isRecord } from "@/shared/guards";

const execute = promisify(execFile);
const decimal = (value: unknown) => (typeof value === "string" && /^-?\d{1,28}(?:\.\d{1,24})?$/.test(value) ? value : null);
const time = (value: unknown) =>
  typeof value === "string" && Number.isFinite(Date.parse(value)) ? new Date(value).toISOString() : null;
const list = (value: unknown) => (Array.isArray(value) ? value.filter(isRecord) : []);

function quote(result: unknown, symbol: string) {
  const row = list(result).find((item) => item.symbol === symbol);
  if (!row || !decimal(row.last)) return null;
  const extended = [
    ["pre_market", "盘前"],
    ["post_market", "盘后"],
    ["overnight", "夜盘"],
  ]
    .flatMap(([field, label]) => {
      const data = row[field];
      if (!isRecord(data)) return [];
      const at = time(data.timestamp),
        price = decimal(data.last);
      return at && price ? [{ label, at, price }] : [];
    })
    .sort((a, b) => b.at.localeCompare(a.at));
  return {
    last: decimal(row.last),
    prevClose: decimal(row.prev_close),
    changePercent: decimal(row.change_percentage),
    high: decimal(row.high),
    low: decimal(row.low),
    at: time(row.timestamp),
    extended: extended[0] ?? null,
  };
}

function news(result: unknown) {
  return list(result)
    .flatMap((row) => {
      const at = time(row.published_at);
      if (!at || typeof row.id !== "string" || !/^\d{1,18}$/.test(row.id) || typeof row.title !== "string") return [];
      const title = row.title
        .replace(/[\p{Cc}\p{Cf}<>]/gu, " ")
        .trim()
        .slice(0, 150);
      return title ? [{ at, title, url: "https://longbridge.cn/news/" + row.id }] : [];
    })
    .slice(0, 5);
}

const fields = new Map([
  ["OperatingRevenue", "营业收入"],
  ["NetProfit", "净利润"],
  ["EPS", "每股收益"],
  ["GrossMgn", "毛利率"],
]);
function financials(result: unknown) {
  if (!isRecord(result) || !isRecord(result.list) || !isRecord(result.list.IS)) return [];
  return list(result.list.IS.indicators).flatMap((row) =>
    list(row.accounts).flatMap((account) => {
      const name = fields.get(String(account.field));
      if (!name || typeof row.currency !== "string" || !/^[A-Z]{3}$/.test(row.currency)) return [];
      const unit = account.field === "GrossMgn" ? "%" : row.currency;
      return list(account.values)
        .slice(0, 2)
        .flatMap((item) => {
          const value = decimal(item.value);
          if (!value || typeof item.period !== "string" || !/^[\dA-Z -]{4,16}$/.test(item.period)) return [];
          return [{ name, unit, period: item.period, value, yoyPercent: decimal(item.yoy) }];
        });
    }),
  );
}

// 只读白名单。只把单只公开代码传给 CLI，不读取账户、接入凭证或接受任意命令行参数。
export async function publicMarket(args: unknown[], signal: AbortSignal) {
  const [kind, symbol, annual] = args;
  if (typeof symbol !== "string" || !/^(?:[A-Z]{1,8}(?:[.-][A-Z])?\.US|\d{1,5}\.HK|\d{6}\.(?:SH|SZ))$/.test(symbol))
    throw Error("不支持该证券代码");
  let command: string[];
  if (kind === "quote") command = ["quote", symbol];
  else if (kind === "news") command = ["news", symbol, "--count", "5"];
  else if (kind === "financials")
    command = ["financial-report", symbol, "--kind", "IS", "--report", annual === true ? "af" : "qf"];
  else throw Error("不支持此市场数据");
  const { stdout } = await execute(
    process.env.LONGBRIDGE_SERVE_BIN || "longbridge",
    [...command, "--format", "json", "--lang", "zh-CN"],
    { signal, timeout: 15000, maxBuffer: 2_000_000, encoding: "utf8", windowsHide: true },
  );
  const data: unknown = JSON.parse(stdout);
  return kind === "quote" ? quote(data, symbol) : kind === "news" ? news(data) : financials(data);
}
