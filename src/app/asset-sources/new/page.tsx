import { shanghaiDay } from "@/domain/daily-asset-snapshots";
import { redirect } from "next/navigation";

import {
  redirectLoopbackIpToLocalhost,
  type PageSearchParams,
} from "@/server/auth/canonical-origin";
import { getServices } from "@/server/composition";
import { AssetSourceFlow } from "@/ui/asset-source-flow";
import { WorkbenchPage } from "@/ui/workbench-page";

export const dynamic = "force-dynamic";

export default async function NewAssetSourcePage({
  searchParams,
}: {
  searchParams: PageSearchParams;
}) {
  await redirectLoopbackIpToLocalhost("/asset-sources/new", searchParams);
  const services = getServices();
  if ((await services.auth.currentSession()) === null) redirect("/");

  return (
    <WorkbenchPage className="page-workbench-destination page-asset-source-flow">
      <AssetSourceFlow currentDay={shanghaiDay(services.clock.now())} />
    </WorkbenchPage>
  );
}
