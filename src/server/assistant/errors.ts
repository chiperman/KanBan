export class AssistantError extends Error {
  readonly status: number;

  constructor(message: string, status = 400) {
    super(message);
    this.status = status;
  }
}

export function conflict(): never {
  throw new AssistantError("会话或模型设置已变更，请重新打开后再试。", 409);
}

export function modelFailure(status?: number) {
  if (status === 401 || status === 403) return "模型服务拒绝访问，请检查 API Key 和模型权限。";
  if (status === 429) return "模型服务的额度不足或请求过多，请核对用量或稍后重试。";
  if (status === 404) return "找不到模型或接口，请检查服务地址和模型 ID。";
  if (status === 400 || status === 422) return "模型未接受请求，请使用支持流式对话和工具调用的模型。";
  return "未能完成模型请求，请检查服务是否运行、地址是否正确，或稍后重试。";
}

export function assistantResponse(error: unknown) {
  if (error instanceof AssistantError) return Response.json({ error: error.message }, { status: error.status });
  return Response.json({ error: "无法确认资产助手的状态，请重新打开核对后再试。" }, { status: 500 });
}

// 不依赖 Content-Length。分块传输和解压后的数据也按实际字节数限制。
export async function readLimitedText(body: ReadableStream<Uint8Array>, limit: number, message: string) {
  let size = 0;
  const chunks: Uint8Array[] = [];
  const reader = body.getReader();
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > limit) {
        await reader.cancel().catch(() => {});
        throw new AssistantError(message, 413);
      }
      chunks.push(value);
    }
    return Buffer.concat(chunks).toString("utf8");
  } finally {
    reader.releaseLock();
  }
}

export async function readBody(request: Request) {
  if (!request.body || request.headers.get("content-type")?.split(";")[0].trim().toLowerCase() !== "application/json") {
    throw new AssistantError("请求格式不正确。");
  }
  const text = await readLimitedText(request.body, 32_768, "请求内容过长。");
  try { return JSON.parse(text) as unknown; }
  catch { throw new AssistantError("请求格式不正确。"); }
}
