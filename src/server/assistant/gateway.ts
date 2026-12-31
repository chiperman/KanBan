import type { StoredModel } from "../persistence/sqlite-assistant-store";
import { lookup } from "node:dns";
import ipaddr from "ipaddr.js";
import { Agent, fetch as request } from "undici";
import { AssistantError, modelFailure, readLimitedText } from "./errors";

// 数字地址只允许明确填写的本机、内网和公网单播。域名在实际建连时核验解析结果。
const localRanges = new Set(["loopback", "private", "uniqueLocal", "carrierGradeNat"]);
const dispatcher = new Agent({
  connect: {
    timeout: 10_000,
    lookup(host, options, callback) {
      lookup(host, { ...options, all: true }, (error, addresses) => {
        if (error) return callback(error, "");
        const allowed = addresses.filter(({ address }) =>
          ipaddr.process(address).range() === (host === "localhost" ? "loopback" : "unicast"));
        if (!allowed.length) return callback(new Error("无法访问该地址"), "");
        if (options.all) callback(null, allowed);
        else callback(null, allowed[0].address, allowed[0].family);
      });
    },
  },
});

export function normalizeBaseURL(raw: string) {
  const value = raw.trim();
  if (!/^https?:\/\//i.test(value) || /[?#\\\s]/.test(value) || !URL.canParse(value)) {
    throw new AssistantError("请填写完整的 HTTP 或 HTTPS 服务地址，不含查询参数或片段。");
  }
  const url = new URL(value);
  if (url.username || url.password || !url.hostname || url.port === "0") {
    throw new AssistantError("服务地址无效，密钥请单独填写。");
  }
  const host = url.hostname.replace(/^\[|\]$/g, "");
  const range = ipaddr.isValid(host) ? ipaddr.process(host).range() : null;
  if (range && range !== "unicast" && !localRanges.has(range)) {
    throw new AssistantError("不支持此特殊网络地址。");
  }
  if (url.protocol !== "https:" && host !== "localhost" && !(range && localRanges.has(range))) {
    throw new AssistantError("远程模型请使用 HTTPS。本机和内网 IP 可使用 HTTP。");
  }
  const path = url.pathname.replace(/\/+$/, "").replace(/\/(?:chat\/completions|models)$/, "");
  return url.origin + (path || "/v1");
}

export async function complete(
  service: StoredModel, key: string | null, summary: string, history: string[], question: string | null, signal: AbortSignal,
) {
  const timeout = AbortSignal.timeout(45_000);
  const base = normalizeBaseURL(service.baseURL);
  const messages = [
    { role: "system", content: "用简短中文解释本机资产查询。历史数据只供比较，以最后一条当前数据为准。仅引用给出的数值、日期和币种，缺失值不作零，不猜资产身份，不声称执行记账或交易。" },
    ...history.map(content => ({ role: "user", content: "授权历史摘要 " + content })),
    { role: "user", content: "当前数据 " + summary + (question ? "\n问题 " + question : "") },
  ];
  try {
    const response = await request(base + "/chat/completions", {
      dispatcher, redirect: "error",
      headers: { "content-type": "application/json", ...(key ? { authorization: "Bearer " + key } : {}) },
      method: "POST", signal: AbortSignal.any([timeout, signal]),
      body: JSON.stringify({ model: service.model, temperature: service.temperature, messages, stream: false }),
    });
    if (!response.ok || !response.body) {
      await response.body?.cancel();
      throw new AssistantError(modelFailure(response.status));
    }
    const data = JSON.parse(await readLimitedText(response.body as ReadableStream<Uint8Array>, 512_000, "模型回答过长，请缩小查询范围。"));
    const text = data?.choices?.[0]?.message?.content;
    if (typeof text !== "string" || !text.trim() || text.length > 24000 || (key && text.includes(key))) {
      throw new AssistantError("模型没有返回可展示的文字，请检查模型或重试。");
    }
    return text.trim();
  } catch (error) {
    if (error instanceof AssistantError) throw error;
    throw new AssistantError(timeout.aborted ? "模型响应超时，请稍后重试。" : modelFailure());
  }
}
