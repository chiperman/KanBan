import type { Client, Tool } from "@modelcontextprotocol/client";
import { isRecord } from "@/shared/guards";
import { requirePreview } from "./errors";

// tools.read is checked separately by OAuth. Never execute arbitrary tools
// from the catalog, including tools self-described as read-only.
const contracts = {
  promptAccountSelection: { keys: ["scope"], purpose: /账户|帐户|账本|账号|account|portfolio/i },
  queryStockPosition: { keys: ["fundKey", "rzrqFundKey", "manualId"], purpose: /持仓|持股|资产|仓位|holding|position/i },
  queryPnlSummary: { keys: ["fundKey", "rzrqFundKey", "manualId", "fundId", "custId", "startDate", "endDate"], purpose: /净值|收益|盈亏|profit|pnl/i },
  queryMoneyHistory: { keys: ["fundKey", "rzrqFundKey", "manualId", "startDate", "endDate", "page", "count"], purpose: /流水|资金明细|交易记录|transaction/i },
  queryDayProfitSummary: { keys: ["fundKey", "rzrqFundKey", "manualId", "fundId", "custId", "date"], purpose: /盈亏|profit/i },
  queryFundAccount: { keys: ["fundId", "custId"], purpose: /基金|fund/i },
};
const readPurpose = /查询|查阅|查看|读取|只读|获取|检索|列出|展示|返回|统计|分析|披露|\b(?:query|read|fetch|list|get|view|retrieve|show|return|summarize)\b/i;
const selectAccount = /选择账户|选择账号|账户选择|账号选择|选择.*账本|\bselect\b/i;
const unsafe = /下单|撤单|写入|转账|划转|交易指令|发起交易|修改|删除|更新(?!时间|日期|频率)|清空|清除|重置|移除|撤销|更改|变更|改写|覆盖|导入|上传|设置委托|新增|创建|添加|提交|录入|编辑|保存交易|执行交易|绑定券商|执行买卖|申购指令|赎回指令|\b(?:write|add|create|insert|edit|record transaction|clear|remove|reset|cancel|replace|upload|import|execute|delete|submit|transfer|update|modify|place order|buy|sell)\b/i;

function rejection(tools: Tool[], name: keyof typeof contracts) {
  const matches = tools.filter(tool => tool.name === name);
  if (!matches.length) return "absent";
  if (matches.length !== 1) return "duplicate";
  const { inputSchema, title, description, annotations } = matches[0];
  const purpose = [title, description, annotations?.title].join(" ");
  const { keys, purpose: subject } = contracts[name];
  const props = inputSchema.properties;
  // MCP defaults may be serialized explicitly. Hints never grant access.
  const defaults = annotations?.readOnlyHint === false && annotations.destructiveHint === true;
  if (!defaults && (annotations?.readOnlyHint === false || annotations?.destructiveHint === true)) return "hints";
  const reading = readPurpose.test(purpose) || (name === "promptAccountSelection" && selectAccount.test(purpose));
  if (!reading || !subject.test(purpose) || unsafe.test(purpose)) return "purpose";
  // Reject unhandled constraints (including allOf / conditional schemas).
  if (Object.keys(inputSchema).some(k => !["$schema", "type", "title", "description", "properties", "required", "additionalProperties"].includes(k)) ||
      (inputSchema.additionalProperties !== undefined && typeof inputSchema.additionalProperties !== "boolean")) return "schema";
  if (!isRecord(props) || Object.values(props).some(prop => isRecord(prop) && "x-mcp-header" in prop) ||
      inputSchema.required?.some(key => !keys.includes(key))) return "schema";
  for (const key of keys) {
    const prop = props[key];
    if (!isRecord(prop)) return "schema";
    const type = prop.type;
    if (Object.keys(prop).some(k => !["type", "title", "description", "default", "enum"].includes(k))) return "schema";
    if (type !== undefined && type !== "string" && !(Array.isArray(type) && type.length === 2 &&
      type.includes("string") && type.includes("null"))) return "schema";
    if (prop.enum !== undefined && (!Array.isArray(prop.enum) || !prop.enum.every(v => typeof v === "string"))) return "schema";
    if (key !== "scope" && prop.enum !== undefined) return "schema";
  }
  return null;
}

function payload(result: Awaited<ReturnType<Client["callTool"]>>) {
  if (result.isError) return null;
  let data: unknown = result.structuredContent;
  if (data == null && result.content.length === 1 && result.content[0].type === "text") {
    try { data = JSON.parse(result.content[0].text); } catch { return null; }
  }
  return isRecord(data) && !data.error && data.success !== false && data.ok !== false &&
    (data.error_code == null || data.error_code === 0 || data.error_code === "0") ? data : null;
}

export async function listTools(client: Client, signal: AbortSignal, authorized: () => Promise<boolean>) {
  const options = { signal, timeout: 20_000 };
  const tools: Tool[] = [];
  const seen = new Set<string>();
  let cursor: string | undefined;
  // listTools() folds repeated cursor pages away. Check each validated
  // protocol response before any duplicate can disappear from the catalog.
  if (client.getServerCapabilities()?.tools) do {
    requirePreview(await authorized(), "本机同步已停止");
    const page = await client.request({ method: "tools/list", params: cursor === undefined ? {} : { cursor } }, options);
    tools.push(...page.tools);
    cursor = page.nextCursor;
    if (cursor !== undefined) {
      requirePreview(!seen.has(cursor) && seen.size < 10, "工具目录分页异常");
      seen.add(cursor);
    }
  } while (cursor !== undefined);
  requirePreview(await authorized(), "本机授权操作已失效");
  return tools;
}

export async function runQueries(client: Client, signal: AbortSignal, plan: (input: unknown) => Promise<unknown>,
  denied: () => boolean) {
  const options = { signal, timeout: 20_000 };
  const tools = await listTools(client, signal, async () => await plan(null) === true);
  const names = Object.keys(contracts) as Array<keyof typeof contracts>;
  const rejected = Object.fromEntries(names.map(name => [name, rejection(tools, name)]));
  const accepted = names.filter(name => !rejected[name]);
  const scope = tools.find(tool => tool.name === "promptAccountSelection")?.inputSchema.properties?.scope;
  const scopes = isRecord(scope) && scope.enum !== undefined ? scope.enum : ["all"];
  let results: unknown[] = [];
  // Ownership and arguments are rechecked for every page. Return each batch
  // to the host separately so a long account history never fills one IPC frame.
  for (;;) {
    const calls = await plan({ names: accepted, rejected, scopes, results });
    if (calls === null) return [];
    requirePreview(Array.isArray(calls), "只读查询参数无效");
    results = [];
    for (const call of calls) {
      requirePreview(await plan(null) === true, "本机同步已停止");
      signal.throwIfAborted();
      const name = accepted.find(name => name === call?.name);
      const args: unknown = call?.arguments;
      requirePreview(name && isRecord(args), "未声明的只读查询");
      const { keys } = contracts[name];
      requirePreview(Object.keys(args).length === keys.length && keys.every(key =>
        typeof args[key] === "string" && args[key].length <= 512), "只读查询参数无效");
      // Page-level requests do not populate the SDK catalog cache. Bind
      // validation to the exact definition approved in this session.
      const toolDefinition = tools.find(tool => tool.name === name);
      requirePreview(toolDefinition, "只读工具声明缺失");
      try {
        results.push(payload(await client.callTool({ name, arguments: args }, { ...options, toolDefinition })));
      } catch (error) {
        if (denied() || signal.aborted) throw error;
        results.push(null);
      }
    }
  }
}
