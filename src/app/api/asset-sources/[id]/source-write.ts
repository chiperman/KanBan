import type { AppServices } from "@/server/app-services";
import { rejectCrossOrigin } from "@/server/auth/request-origin";
import { withOwner } from "@/server/http/owner-route";
import type { AssetSourceSummary } from "@/server/ports";

export function sourceWrite(
  handle: (
    services: AppServices,
    request: Request,
    source: AssetSourceSummary | undefined,
  ) => Promise<Response>,
) {
  const authorized = withOwner(async (services, request: Request, id: string) => {
    const source = (await services.assetSources.list()).find((item) => item.id === id);
    return handle(services, request, source);
  });
  return async (request: Request, { params }: { params: Promise<{ id: string }> }) => {
    const originError = rejectCrossOrigin(request);
    if (originError) return originError;
    return authorized(request, (await params).id);
  };
}
