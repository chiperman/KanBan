import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { listTools, runQueries } from "./queries";
import manifest from "../manifest.json" with { type: "json" };
import { tzzbClientName } from "@/shared/tzzb-preview";
import { isRecord } from "@/shared/guards";
import { PreviewError, QueryError, requirePreview } from "./errors";

export const issuer = "https://tzzb.10jqka.com.cn/";
export const resource = issuer + "mcp";

export async function verifyMcp(accessToken: string, signal: AbortSignal) {
  await connectMcp(accessToken, signal);
}

export async function connectMcp(accessToken: string, signal: AbortSignal, plan?: (input: unknown) => Promise<unknown>,
  catalog?: () => Promise<boolean>) {
  let networkFailure = false;
  let status: number | undefined;
  const timeout = AbortSignal.timeout(plan ? 120_000 : 25_000);
  const querySignal = AbortSignal.any([signal, timeout]);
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
  const client = new Client({ name: tzzbClientName, version: manifest.version });
  try {
    await client.connect(transport, { signal: querySignal, timeout: 20000 });
    querySignal.throwIfAborted();
    if (catalog) return await listTools(client, querySignal, catalog);
    if (plan) return await runQueries(client, querySignal, plan, () => status === 401 || status === 403);
  } catch (e) {
    if (e instanceof PreviewError) throw e;
    if (timeout.aborted ||
        (isRecord(e) && e.code === "REQUEST_TIMEOUT" && !signal.aborted)) {
      throw new QueryError("timeout", "同花顺连接超时，未保留原始错误。");
    }
    if (signal.aborted) throw new QueryError("connection", "已取消同花顺连接，未保留原始错误。");
    if (status === 401 || status === 403) {
      throw new QueryError("reauthorize", "同花顺拒绝了当前只读授权，未保留原始错误。");
    }
    if (networkFailure) {
      throw new QueryError("network", "未能连接同花顺 MCP 服务，未保留原始错误。");
    }
    throw new QueryError("connection", "MCP 连接未完成。", status && status >= 500 ? "unavailable" : "invalid");
  } finally {
    if (transport.sessionId) await transport.terminateSession().catch(() => {});
    await client.close().catch(() => {});
  }
}
