import { isRefreshableAssetSource } from "@/domain/asset-sources";
import { withOwner } from "@/server/http/owner-route";
import { supportsLongbridgeCandlesticks } from "@/domain/longbridge-symbols";
import { AssetSourcePluginExecutionError } from "@/server/asset-sync-diagnostics";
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

export const GET = withOwner(async (
  services,
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) => {
  const { id } = await params;
  const source = await services.assetSources.get(id);
  if (!source) return Response.json({ error: "资产来源不存在" }, { status: 404 });

  const url = new URL(request.url);
  const symbol = url.searchParams.get("symbol");
  const period = candlePeriod(url.searchParams.get("period"));
  if (symbol === null || !supportsLongbridgeCandlesticks(symbol)) {
    return Response.json({ error: "该标的不支持查看 K 线" }, { status: 400 });
  }
  if (period === null) {
    return Response.json({ error: "K 线周期无效" }, { status: 400 });
  }
  let provider = source;
  if (source.kind === "longbridge") {
    if (!isRefreshableAssetSource(source)) {
      return Response.json({ error: "长桥来源已断开或凭据不可用，无法读取 K 线" }, { status: 409 });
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
  } else {
    return Response.json({ error: "该来源不支持查看 K 线" }, { status: 400 });
  }

  try {
    if (period === "five-day") {
      const trend = await services.longbridgeHoldingCandlesticks.readFiveDayTrend({
        source: provider,
        symbol,
      });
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
    return Response.json(
      { symbol, period, candles },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (error) {
    const message = error instanceof AssetSourcePluginExecutionError || (source.kind === "longbridge" && error instanceof Error)
      ? error.message : "长桥暂时无法读取行情，请稍后重试。";
    return Response.json({ error: message }, { status: 500 });
  }
});
