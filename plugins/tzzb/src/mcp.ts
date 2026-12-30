import { Client, StreamableHTTPClientTransport, type Tool } from "@modelcontextprotocol/client";
import manifest from "../manifest.json" with { type: "json" };
import { isRecord } from "@/shared/guards";
import { AccountError, inspectPositions, PreviewError, QueryError, requirePreview, selectBroker } from "./positions";

export const issuer = "https://tzzb.10jqka.com.cn/";
export const resource = issuer + "mcp";
const accounts = "promptAccountSelection";
const positions = "queryStockPosition";

function stringParameter(value: unknown) {
  if (!isRecord(value)) return false;
  const type = value.type;
  return type === undefined || type === "string" ||
    (Array.isArray(type) && type.length === 2 && type.includes("string") && type.includes("null"));
}

function queryContract(tools: Tool[], name: typeof accounts | typeof positions) {
  const found = tools.filter(t => t.name === name);
  requirePreview(found.length === 1, name + " 未提供或存在重复声明。");
  const { inputSchema, description, annotations, title } = found[0];
  const props = inputSchema.properties;
  const keys = name === accounts ? ["scope"] : ["fundKey", "rzrqFundKey", "manualId"];
  const missing = keys.filter(k => !isRecord(props) || !stringParameter(props[k]));
  requirePreview(isRecord(props) && !missing.length && (inputSchema.required ?? []).every(k => keys.includes(k)),
    name + (missing.length ? " 缺少预期的字符串参数 " + missing.join("、") : " 需要额外的必填参数") + "，未调用。");
  // MCP annotations are hints, not grants. The generic false/true pair is
  // the protocol default. Authorization is checked at the OAuth boundary.
  const text = [title, annotations?.title, description].join(" ");
  const subject = name === accounts ? /账户|帐户|账本|账号|account|portfolio/i : /持仓|持股|资产|仓位|holding|position/i;
  requirePreview(subject.test(text) && !/下单|撤单|写入|发起转账|发起交易|划转资金|修改账户|删除账户|更新持仓|提交委托|绑定券商|执行买卖|\b(?:write|execute|delete|submit|transfer|place order)\b/i.test(text),
    name + " 的用途与只读查询不符，已停止。");
  return props;
}

function objectResult(name: string, result: Awaited<ReturnType<Client["callTool"]>>) {
  requirePreview(!result.isError, name + " 查询失败，请检查授权和电脑端数据。");
  let data: unknown = result.structuredContent;
  if (data == null && result.content.length === 1 && result.content[0].type === "text") {
    try { data = JSON.parse(result.content[0].text); }
    catch { throw new PreviewError(name + " 返回了非 JSON 文本，已丢弃原文。"); }
  }
  requirePreview(isRecord(data) && !data.error, name + " 未返回结构化查询结果。");
  return data;
}

type QueryStage = "tools" | "accounts" | "positions";

async function queryPositions(client: Client, signal: AbortSignal, expectedAccount: string | undefined,
  enter: (stage: QueryStage) => void, confirmedUnnamed: boolean) {
  const options = { signal, timeout: 20000 };
  const { tools } = await client.listTools({}, options);
  const parameters = queryContract(tools, accounts);
  queryContract(tools, positions);
  const scopeOptions = isRecord(parameters.scope) && Array.isArray(parameters.scope.enum) ? parameters.scope.enum : ["all"];
  const scope = ["stock", "all"].find(s => scopeOptions.includes(s));
  requirePreview(scope, "普通股票账户查询范围未确认。");
  enter("accounts");
  const listing = objectResult(accounts, await client.callTool({ name: accounts, arguments: { scope } }, options));
  const account = selectBroker(listing, confirmedUnnamed);
  if (expectedAccount && account.id !== expectedAccount) throw new AccountError("普通账户身份发生变化，已停止读取持仓。");
  enter("positions");
  const data = objectResult(positions, await client.callTool({
    name: positions, arguments: { fundKey: account.id, rzrqFundKey: "", manualId: "" },
  }, options));
  return inspectPositions(data, account);
}

export async function readPreview(accessToken: string, signal: AbortSignal, expectedAccount?: string,
  onStage?: (stage: QueryStage) => void, confirmedUnnamed = !!expectedAccount) {
  let stage: QueryStage = "tools";
  const enter = (next: QueryStage) => { stage = next; onStage?.(next); };
  let networkFailure = false;
  let status: number | undefined;
  const timeout = new AbortController();
  const timer = setTimeout(() => timeout.abort(), 65_000);
  timer.unref();
  const requestTimeout = new AbortController();
  const requestTimer = setTimeout(() => requestTimeout.abort(), 25_000);
  requestTimer.unref();
  const querySignal = AbortSignal.any([signal, timeout.signal, requestTimeout.signal]);
  const transport = new StreamableHTTPClientTransport(new URL(resource), {
    authProvider: { token: async () => accessToken },
    requestInit: { redirect: "error", cache: "no-store" },
    fetch: async (url, init) => {
      requirePreview(String(url) === resource && ["GET", "POST", "DELETE"].includes(init?.method ?? "GET"),
        "拒绝访问非投资账本 MCP 的地址。");
      const post = init?.method === "POST";
      if (post) status = undefined;
      try {
        const response = await fetch(url, { ...init, redirect: "error", signal: AbortSignal.any([
          querySignal, ...(init?.signal ? [init.signal] : []),
        ]) });
        if (post) status = response.status;
        return response;
      } catch (error) {
        if (post) networkFailure = true;
        throw error;
      }
    },
  });
  const client = new Client({ name: "KanBan TZZB", version: manifest.version }, { listMaxPages: 5 });
  try {
    await client.connect(transport, { signal: querySignal, timeout: 20000 });
    return await queryPositions(client, querySignal, expectedAccount, enter, confirmedUnnamed);
  } catch (e) {
    if (e instanceof PreviewError) throw e;
    if (timeout.signal.aborted || requestTimeout.signal.aborted ||
        (isRecord(e) && e.code === "REQUEST_TIMEOUT" && !signal.aborted)) {
      throw new QueryError("timeout", "同花顺查询超时，未保留原始错误。");
    }
    if (signal.aborted) throw new QueryError("connection", "已取消同花顺查询，未保留原始错误。");
    if (status === 401 || status === 403) {
      throw new QueryError("reauthorize", "同花顺拒绝了当前只读授权，未保留原始错误。");
    }
    if (networkFailure) {
      throw new QueryError("network", "未能连接同花顺 MCP 服务，未保留原始错误。");
    }
    throw new QueryError("connection", "MCP " + stage + " 未完成。", status && status >= 500 ? "unavailable" : "invalid");
  } finally {
    clearTimeout(timer);
    clearTimeout(requestTimer);
    if (transport.sessionId) await transport.terminateSession().catch(() => {});
    await client.close().catch(() => {});
  }
}
