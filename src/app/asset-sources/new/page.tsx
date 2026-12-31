import { shanghaiDay } from "@/domain/daily-asset-snapshots";
import { redirect } from "next/navigation";

import {
  redirectLoopbackIpToLocalhost,
  type PageSearchParams,
} from "@/server/auth/canonical-origin";
import { getServices } from "@/server/composition";
import { AssetSourceFlow } from "@/ui/asset-source-flow";
import { WorkbenchPage } from "@/ui/workbench-page";
import { localTzzbEntry } from "../tzzb/access";

export const dynamic = "force-dynamic";

export default async function NewAssetSourcePage({
  searchParams,
}: {
  searchParams: PageSearchParams;
}) {
  await redirectLoopbackIpToLocalhost("/asset-sources/new", searchParams);
  const services = getServices();
  if ((await services.auth.currentSession()) === null) redirect("/");
  const tzzb = (await searchParams).mode === undefined
    ? await localTzzbEntry(services.pluginManagement?.status()) : undefined;

  return (
    <WorkbenchPage className="page-workbench-destination page-asset-source-flow">
      <AssetSourceFlow fromDirectory={(await searchParams).from === "sources"} currentDay={shanghaiDay(services.clock.now())} tzzbEntry={tzzb} />
    </WorkbenchPage>
  );
}
