import { cryptoHistoryFileLimit } from "@/domain/crypto-history";
import { shanghaiDay } from "@/domain/daily-asset-snapshots";
import { CryptoHistoryError } from "@/server/crypto-history";
import { ownerWrite, withOwner } from "@/server/http/owner-route";
import { isRecord } from "@/shared/guards";

export const dynamic = "force-dynamic";

const unavailable = () => Response.json({ error: "此环境未开启历史导入" }, { status: 503 });
const result = (value: unknown) => Response.json(value, { headers: { "Cache-Control": "no-store" } });
function failure(error: unknown) {
  return error instanceof CryptoHistoryError
    ? Response.json({ error: error.message }, { status: 400 })
    : Response.json({ error: "未能核对本地历史，请刷新后重试" }, { status: 500 });
}

export const GET = withOwner(async services => {
  if (!services.cryptoHistory) return unavailable();
  try {
    return result(services.cryptoHistory.reviewCryptoHistory(shanghaiDay(services.clock.now())));
  } catch (error) { return failure(error); }
});

async function readDocument(request: Request) {
  const tooLarge = new CryptoHistoryError("文件超过 12 MB，请按年份分批导入");
  if (Number(request.headers.get("content-length")) > cryptoHistoryFileLimit) throw tooLarge;
  if (!request.body) throw new CryptoHistoryError("导入请求为空，请重新选择文件");
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.length;
      if (size > cryptoHistoryFileLimit) throw tooLarge;
      chunks.push(value);
    }
  } finally {
    await reader.cancel().catch(() => undefined);
  }
  try { return JSON.parse(Buffer.concat(chunks).toString("utf8")) as unknown; }
  catch { throw new CryptoHistoryError("无法读取 JSON 文件，请检查格式"); }
}

export const POST = ownerWrite(async (services, request) => {
  if (!services.cryptoHistory) return unavailable();
  try {
    const body = await readDocument(request);
    if (!isRecord(body) || !body.document || (body.action !== "preview" && body.action !== "apply") ||
        (body.action === "apply" && (typeof body.revision !== "string" || !body.revision))) {
      throw new CryptoHistoryError("导入请求不完整，请重新预览");
    }
    const revision = body.action === "apply" ? body.revision as string : undefined;
    const review = services.cryptoHistory.reviewCryptoHistory(shanghaiDay(services.clock.now()), body.document, revision);
    return result(review);
  } catch (error) { return failure(error); }
});
