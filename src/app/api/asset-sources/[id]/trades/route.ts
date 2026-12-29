import { isRefreshableAssetSource } from "@/domain/asset-sources";
import type { LongbridgeTradeSide } from "@/domain/longbridge-trades";
import { LongbridgeTradeUnavailableError } from "@/server/asset-sources/longbridge-trades";
import { withOwner } from "@/server/http/owner-route";

export const dynamic = "force-dynamic";

function day(value: string | null): string | undefined | null {
  if (value === null || value === "") return undefined;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const [year, month, date] = value.split("-").map(Number);
  const parsed = new Date(Date.UTC(year, month - 1, date));
  return parsed.getUTCFullYear() === year && parsed.getUTCMonth() === month - 1 && parsed.getUTCDate() === date
    ? value : null;
}

function count(value: string | null, fallback: number, maximum: number): number | null {
  if (value === null || value === "") return fallback;
  if (!/^\d+$/.test(value)) return null;
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) && parsed <= maximum ? parsed : null;
}

function tradeSide(value: string | null): LongbridgeTradeSide | undefined | null {
  if (value === null || value === "") return undefined;
  return ["buy", "sell", "unknown"].includes(value) ? value as LongbridgeTradeSide : null;
}

export const GET = withOwner(async (
  services,
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) => {
  const { id } = await params;
  const source = await services.assetSources.get(id);
  if (!source) return Response.json({ error: "资产来源不存在" }, { status: 404 });
  if (source.kind !== "longbridge") {
    return Response.json({ error: "只有长桥证券来源支持查看历史成交" }, { status: 400 });
  }
  if (!isRefreshableAssetSource(source)) {
    return Response.json({ error: "长桥来源已断开或凭据不可用，无法读取历史成交" }, { status: 409 });
  }

  const url = new URL(request.url);
  const view = url.searchParams.get("view");
  const scopeValue = url.searchParams.get("scope") ?? "account";
  const fromDay = day(url.searchParams.get("from"));
  const toDay = day(url.searchParams.get("to"));
  const symbolValue = url.searchParams.get("symbol")?.trim() ?? "";
  const search = url.searchParams.get("search")?.trim() ?? "";
  const side = tradeSide(url.searchParams.get("side"));
  const limit = count(url.searchParams.get("limit"), 50, 200);
  const offset = count(url.searchParams.get("offset"), 0, 1_000_000);
  if (!["days", "list"].includes(view ?? "")) {
    return Response.json({ error: "成交记录视图无效" }, { status: 400 });
  }
  if (!["account", "market"].includes(scopeValue)) {
    return Response.json({ error: "成交日期口径无效" }, { status: 400 });
  }
  if (fromDay === null || toDay === null || (fromDay && toDay && fromDay > toDay)) {
    return Response.json({ error: "成交日期筛选无效" }, { status: 400 });
  }
  if (symbolValue.length > 64 || search.length > 80) {
    return Response.json({ error: "成交筛选条件过长" }, { status: 400 });
  }
  if (side === null) return Response.json({ error: "成交方向筛选无效" }, { status: 400 });
  if (limit === null || offset === null) {
    return Response.json({ error: "成交记录分页参数无效" }, { status: 400 });
  }

  const scope = scopeValue as "account" | "market";
  const refresh = url.searchParams.get("refresh") === "1";
  try {
    if (view === "days") {
      const result = await services.longbridgeTrades.days(source, {
        scope,
        fromDay,
        toDay,
        symbol: symbolValue || undefined,
        refresh,
      });
      return Response.json(result, { headers: { "Cache-Control": "no-store" } });
    }
    const result = await services.longbridgeTrades.list(source, {
      scope,
      fromDay,
      toDay,
      symbol: symbolValue || undefined,
      side,
      search: search || undefined,
      limit,
      offset,
      refresh,
    });
    return Response.json(result, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    if (error instanceof LongbridgeTradeUnavailableError) {
      return Response.json(
        { error: "长桥历史成交暂时无法读取。余额、持仓和其他资产数据不受影响。" },
        { status: 503, headers: { "Cache-Control": "no-store" } },
      );
    }
    return Response.json(
      { error: "历史成交读取失败，请稍后重试。" },
      { status: 500, headers: { "Cache-Control": "no-store" } },
    );
  }
});
