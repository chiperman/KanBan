import { notFound, redirect } from "next/navigation";

import { assetSourceDisplayName } from "@/domain/asset-source-display-name";
import { assetSourceProviderForKind } from "@/server/asset-source-authorization-inputs";
import {
  redirectLoopbackIpToLocalhost,
  type PageSearchParams,
} from "@/server/auth/canonical-origin";
import { getServices } from "@/server/composition";
import { AssetSourceFlow } from "@/ui/asset-source-flow";
import { WorkbenchPage } from "@/ui/workbench-page";

export const dynamic = "force-dynamic";

export default async function ReauthorizeAssetSourcePage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: PageSearchParams;
}) {
  const { id } = await params;
  await redirectLoopbackIpToLocalhost(
    `/asset-sources/${encodeURIComponent(id)}/reauthorize`,
    searchParams,
  );
  const services = getServices();
  if ((await services.auth.currentSession()) === null) redirect("/");
  const source = (await services.assetSources.list()).find((item) => item.id === id);
  const provider = source === undefined ? null : assetSourceProviderForKind(source.kind);
  if (source === undefined || provider === null) notFound();

  return (
    <WorkbenchPage className="page-workbench-destination page-asset-source-flow">
      <AssetSourceFlow
        reauthorization={{
          sourceId: source.id,
          sourceLabel: assetSourceDisplayName(source),
          provider,
        }}
      />
    </WorkbenchPage>
  );
}
