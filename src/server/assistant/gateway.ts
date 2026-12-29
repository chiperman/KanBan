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

// 使用独立 HTTP 客户端，避免框架缓存和日志记录对话。模型和模型列表都禁止跟随重定向。
export function gatewayFetch(baseURL: string, key?: string) {
  const base = normalizeBaseURL(baseURL);
  return async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const target = typeof input === "string" || input instanceof URL ? String(input) : input.url;
    if (target !== base + "/models" && target !== base + "/chat/completions") {
      throw new AssistantError("不支持该模型接口。");
    }
    const headers = new Headers({ "user-agent": "KanBan", accept: "application/json" });
    if (init?.body) headers.set("content-type", "application/json");
    if (key) headers.set("authorization", "Bearer " + key);
    const response = await request(target, {
      dispatcher, redirect: "error", method: init?.method ?? "GET",
      headers: Object.fromEntries(headers), signal: init?.signal ?? undefined,
      body: typeof init?.body === "string" ? init.body : undefined,
    });
    return new Response(response.body as ReadableStream<Uint8Array> | null, {
      status: response.status, headers: Object.fromEntries(response.headers),
    });
  };
}

export async function listModels(base: string, key: string | undefined, signal: AbortSignal) {
  const timeout = AbortSignal.timeout(12_000);
  try {
    const response = await gatewayFetch(base, key)(base + "/models", { signal: AbortSignal.any([timeout, signal]) });
    if (!response.ok || !response.body) {
      await response.body?.cancel();
      throw new AssistantError(response.status === 404 || response.status === 405
        ? "服务没有提供模型列表，可以直接填写模型 ID。" : modelFailure(response.status), 502);
    }
    const payload = JSON.parse(await readLimitedText(response.body, 4_000_000, "模型列表过大，请直接填写模型 ID。"));
    const models = new Set<string>();
    if (Array.isArray(payload?.data)) for (const item of payload.data) {
      const id = item?.id;
      if (typeof id === "string" && /^[^\p{C}]{1,256}$/u.test(id) && id.trim() === id && id !== key && !(key && key.length >= 8 && id.includes(key))) models.add(id);
      if (models.size >= 2000) break;
    }
    if (!models.size) throw new AssistantError("没有可选模型，请检查网关设置或直接填写模型 ID。");
    return [...models];
  } catch (error) {
    if (error instanceof AssistantError) throw error;
    throw new AssistantError(timeout.aborted ? "读取模型列表超时，可重试或直接填写模型 ID。" :
      "未能获取模型列表，请检查服务地址或直接填写模型 ID。", 502);
  }
}
