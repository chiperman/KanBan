import type { Client, Tool } from "@modelcontextprotocol/client";
import { isRecord } from "@/shared/guards";
import { requirePreview } from "./errors";

// tools.read is checked separately by OAuth. Never execute arbitrary tools
// from the catalog, including tools self-described as read-only.
const contracts = {
  promptAccountSelection: { keys: ["scope"], purpose: /账户|帐户|账本|账号|account|portfolio/i },
  queryStockPosition: { keys: ["fundKey", "rzrqFundKey", "manualId"], purpose: /持仓|持股|资产|仓位|holding|position/i },
  queryFundAccount: { keys: ["fundId", "custId"], purpose: /基金|fund/i },
};
const unsafe = /下单|撤单|写入|转账|划转|交易指令|发起交易|修改|删除|更新持仓|提交委托|绑定券商|执行买卖|申购指令|赎回指令|\b(?:write|execute|delete|submit|transfer|update|modify|place order|buy|sell)\b/i;

function supported(tools: Tool[], name: keyof typeof contracts) {
  const matches = tools.filter(tool => tool.name === name);
  if (matches.length !== 1) return false;
  const { inputSchema, title, description, annotations } = matches[0];
  const purpose = [title, description, annotations?.title].join(" ");
  const { keys, purpose: subject } = contracts[name];
  const props = inputSchema.properties;
  if (annotations?.readOnlyHint === false || annotations?.destructiveHint === true) return false;
  if (!subject.test(purpose) || unsafe.test(purpose) || !isRecord(props) ||
      inputSchema.required?.some(key => !keys.includes(key))) return false;
  return keys.every(key => {
    const prop = props[key];
    if (!isRecord(prop) || "x-mcp-header" in prop) return false;
    const type = prop.type;
    return type === "string" || (Array.isArray(type) && type.length === 2 &&
      type.includes("string") && type.includes("null"));
  });
}

function payload(result: Awaited<ReturnType<Client["callTool"]>>) {
  if (result.isError) return null;
  let data: unknown = result.structuredContent;
  if (data == null && result.content.length === 1 && result.content[0].type === "text") {
    try { data = JSON.parse(result.content[0].text); } catch { return null; }
  }
  return isRecord(data) && !data.error && data.success !== false ? data : null;
}

export async function runQueries(client: Client, signal: AbortSignal, plan: (input: unknown) => Promise<unknown>,
  denied: () => boolean) {
  const options = { signal, timeout: 20_000 };
  const { tools } = await client.listTools({}, options);
  const names = (Object.keys(contracts) as Array<keyof typeof contracts>).filter(name => supported(tools, name));
  const scope = tools.find(tool => tool.name === "promptAccountSelection")?.inputSchema.properties?.scope;
  const scopes = isRecord(scope) && scope.enum !== undefined ? scope.enum : ["all"];
  let results: unknown[] = [];
  // The application chooses both discovery and detail requests. Only the
  // private stdio channel can supply a plan. No browser-supplied arguments.
  for (let round = 0; round < 2; round++) {
    const calls = await plan({ names, scopes, results });
    requirePreview(Array.isArray(calls), "只读查询参数无效");
    results = [];
    for (const call of calls) {
      requirePreview(await plan(null) === true, "本机同步已停止");
      signal.throwIfAborted();
      const name = names.find(name => name === call?.name);
      const args: unknown = call?.arguments;
      requirePreview(name && isRecord(args), "未声明的只读查询");
      const { keys } = contracts[name];
      requirePreview(Object.keys(args).length === keys.length && keys.every(key =>
        typeof args[key] === "string" && args[key].length <= 512), "只读查询参数无效");
      try {
        results.push(payload(await client.callTool({ name, arguments: args }, options)));
      } catch (error) {
        if (denied() || signal.aborted) throw error;
        results.push(null);
      }
    }
  }
  return results;
}
