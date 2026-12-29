import { assetSourceOnboardingErrorResponse } from "@/server/asset-source-onboarding-http";
import { assetSourceProviderForKind } from "@/server/asset-source-authorization-inputs";
import { sourceWrite } from "../../source-write";

export const dynamic = "force-dynamic";

export const POST = sourceWrite(async (services, request, source) => {
  const provider = source && assetSourceProviderForKind(source.kind);
  if (!source || !provider) {
    return Response.json({ error: "资产来源不存在或不支持重新授权" }, { status: 404 });
  }
  const body = (await request.json().catch(() => null)) as { id?: unknown } | null;
  if (typeof body?.id !== "string") {
    return Response.json({ error: "授权预览无效" }, { status: 400 });
  }
  try {
    const wallet = provider === "ethereum" || provider === "bsc"
      ? await services.assetSources.get(source.id)
      : null;
    await services.assetSourceOnboarding.confirm(
      provider,
      body.id,
      services.clock.now().toISOString(),
      source.id,
      undefined,
      wallet ? { existing: { includedAssetKeys: wallet.includedAssetKeys, ignoredAssetKeys: wallet.ignoredAssetKeys } } : undefined,
    );
    return Response.json({ ok: true });
  } catch (error) {
    return assetSourceOnboardingErrorResponse(error, "更新授权失败", 400);
  }
});
