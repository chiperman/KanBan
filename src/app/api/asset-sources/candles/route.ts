import { canReadLongbridgeQuotes } from "@/domain/asset-sources";
import { isRecord } from "@/shared/guards";
import { ownerWrite } from "@/server/http/owner-route";
import { supportsLongbridgeCandlesticks } from "@/domain/longbridge-symbols";
import type { LongbridgeHoldingCandlePeriod } from "@/server/ports";

export const dynamic = "force-dynamic";

const CANDLE_PERIODS = new Set<LongbridgeHoldingCandlePeriod>([
  "five-day",
  "day",
  "week",
  "month",
  "year",
  "min-1",
]);

function candlePeriod(value: string | null): LongbridgeHoldingCandlePeriod | null {
  return value !== null && CANDLE_PERIODS.has(value as LongbridgeHoldingCandlePeriod)
    ? value as LongbridgeHoldingCandlePeriod
    : null;
}

export const POST = ownerWrite(async (services, request) => {
  if (new URL(request.url).search || request.headers.get("content-type")?.split(";")[0] !== "application/json") {
    return new Response(null, { status: 400 });
  }
  const body: unknown = await request.json().catch(() => null);
  if (!isRecord(body) || typeof body.sourceId !== "string" || !body.sourceId || body.sourceId.length > 512 ||
      typeof body.symbol !== "string" || body.symbol.length > 64 || typeof body.period !== "string") {
    return Response.json({ error: "行情请求无效" }, { status: 400 });
  }
  const { sourceId: id, symbol } = body;
  const source = await services.assetSources.get(id);
  if (!source) return Response.json({ error: "资产来源不存在" }, { status: 404 });

  const period = candlePeriod(body.period);
  if (!supportsLongbridgeCandlesticks(symbol)) {
    return Response.json({ error: "该标的不支持查看 K 线" }, { status: 400 });
  }
  if (period === null) {
    return Response.json({ error: "K 线周期无效" }, { status: 400 });
  }
  let provider = source;
  let local: { signal: AbortSignal; expiresAt: number } | undefined;
  if (source.kind === "longbridge") {
    if (!canReadLongbridgeQuotes(source)) {
      return Response.json({ error: "长桥连接或行情权限不可用，请检查长桥账户设置。" }, { status: 409 });
    }
    if (!source.snapshot.holdings.some(item => item.symbol === symbol && item.assetClass === "securities")) {
      return Response.json({ error: "该标的不在当前长桥持仓中" }, { status: 404 });
    }
  } else if (source.kind === "manual") {
    const { localTzzbMarketRequest, tzzbMarketData } = await import("@/server/asset-sources/tzzb-market-data");
    if (!localTzzbMarketRequest(request)) return new Response(null, { status: 404 });
    const data = await tzzbMarketData(services.assetSources);
    if (data?.targetId !== id || !data.symbols.includes(symbol)) {
      return Response.json({ error: "无法在同花顺当前持仓中核对该证券，请返回持仓列表查看。" }, { status: 404 });
    }
    if (!data.provider) {
      return Response.json({ error: "请先在长桥连接设置中启用 CLI 行情。" }, { status: 409 });
    }
    provider = data.provider;
    local = { signal: data.signal, expiresAt: data.expiresAt };
  } else {
    return Response.json({ error: "该来源不支持查看 K 线" }, { status: 400 });
  }

  const expired = () => local && (local.signal.aborted || local.expiresAt <= Date.now());
  if (expired()) return new Response(null, { status: 409 });
  try {
    if (period === "five-day") {
      const trend = await services.longbridgeHoldingCandlesticks.readFiveDayTrend({
        source: provider,
        symbol,
      });
      if (expired()) return new Response(null, { status: 409 });
      return Response.json(
        { symbol, period, trend },
        { headers: { "Cache-Control": "no-store" } },
      );
    }
    const candles = await services.longbridgeHoldingCandlesticks.readCandlesticks({
      source: provider,
      symbol,
      period,
    });
    if (expired()) return new Response(null, { status: 409 });
    return Response.json(
      { symbol, period, candles },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch {
    return Response.json({ error: "长桥暂时无法读取行情，请稍后重试。" }, { status: 500 });
  }
});
