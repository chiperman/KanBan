import type { AppServices } from "@/server/app-services";
import type { AssetSourceSummary } from "@/server/ports";

export async function startLongbridgeOAuth(
  services: AppServices,
  request: Request,
  source?: AssetSourceSummary,
) {
  const body = await request.json().catch(() => null) as { mode?: unknown } | null;
  const connectionMode = body?.mode === "both" ? "both" : "sdk";
  try {
    const callback = new URL(
      "/api/asset-sources/longbridge/oauth/callback",
      request.url,
    ).toString();
    const { state, codeVerifier, authorizationUrl } = await services.longbridge.start(callback);
    services.longbridgeOAuthState.rememberStart(state, {
      connectionMode,
      codeVerifier,
      redirectUri: callback,
      ...(source && {
        reauthorization: {
          sourceId: source.id,
          expectedAccountId: source.accountId,
        },
      }),
    });
    return Response.json(source ? { authorizationUrl } : { authorizationUrl, state });
  } catch (error) {
    const fallback = source ? "无法开始长桥重新授权" : "无法开始长桥授权";
    return Response.json(
      { error: error instanceof Error ? error.message : fallback },
      { status: 400 },
    );
  }
}
