import { after } from "next/server.js";
import { isRefreshableAssetSource } from "@/domain/asset-sources";
import { ownerWrite, withOwner } from "@/server/http/owner-route";
import { readAssetRefreshState } from "@/server/refresh/asset-refresh-state";
import type { AssetRefreshIntent } from "@/server/ports";

export const dynamic = "force-dynamic";

export const GET = withOwner(async (services) => {
  return Response.json(await readAssetRefreshState(services), {
    headers: { "Cache-Control": "no-store" },
  });
});

export const POST = ownerWrite(async (services, request) => {
  const body = (await request.json().catch(() => null)) as {
    sourceIds?: unknown;
    intent?: unknown;
  } | null;
  const parsedIntent = parseIntent(body?.intent);
  if (parsedIntent === null) {
    return Response.json({ error: "刷新意图无效" }, { status: 400 });
  }

  const normalizedSourceIds = normalizeSourceIds(body?.sourceIds);
  if (body?.sourceIds !== undefined && normalizedSourceIds === null) {
    return Response.json({ error: "资产来源列表无效" }, { status: 400 });
  }
  if (
    normalizedSourceIds !== undefined &&
    parsedIntent.reason !== "manual-source"
  ) {
    return Response.json(
      { error: "仅单来源意图可以指定批量目标" },
      { status: 400 },
    );
  }
  if (
    Array.isArray(normalizedSourceIds) &&
    parsedIntent.reason === "manual-source" &&
    !normalizedSourceIds.includes(parsedIntent.sourceId)
  ) {
    return Response.json(
      { error: "批量来源必须包含意图目标" },
      { status: 400 },
    );
  }

  const targetIds = normalizedSourceIds ?? (
    parsedIntent.reason === "manual-source"
      ? [parsedIntent.sourceId]
      : []
  );
  const sources = new Map((await services.assetSources.listConnections()).filter(isRefreshableAssetSource)
    .map(source => [source.id, source.kind]));
  if (targetIds.some(id => !sources.has(id))) {
    return Response.json(
      { error: "资产来源未连接或只读凭证不可用" },
      { status: 409 },
    );
  }

  const report = await services.assetSynchronization.request({
    intent: parsedIntent,
    ...(Array.isArray(normalizedSourceIds)
      ? { sourceIds: normalizedSourceIds }
      : {}),
  });
  if (!report.skipped && report.sourceResults?.some(result =>
    result.outcome !== "superseded" && sources.get(result.sourceId) === "longbridge")) {
    const history = services.longbridgeDailyAssets;
    if (history) after(() => history.run());
  }
  return Response.json(report);
});

function parseIntent(value: unknown): AssetRefreshIntent | null {
  if (value === null || typeof value !== "object") return null;
  const intent = value as { reason?: unknown; sourceId?: unknown };
  if (intent.reason === "manual-global") return { reason: intent.reason };
  if (
    intent.reason === "manual-source" &&
    typeof intent.sourceId === "string" &&
    intent.sourceId.trim() !== ""
  ) {
    return { reason: intent.reason, sourceId: intent.sourceId.trim() };
  }
  if (
    intent.reason === "page-entry" ||
    intent.reason === "foreground" ||
    intent.reason === "interval"
  ) return { reason: intent.reason };
  return null;
}

function normalizeSourceIds(value: unknown): string[] | undefined | null {
  if (value === undefined) return undefined;
  if (!Array.isArray(value) || value.length === 0) return null;
  const sourceIds = value.map((sourceId) =>
    typeof sourceId === "string" ? sourceId.trim() : "",
  );
  if (sourceIds.some((sourceId) => sourceId === "")) return null;
  return [...new Set(sourceIds)];
}
