import { headers } from "next/headers";
import { notFound } from "next/navigation";

import { LockedHome } from "@/app/locked-home";
import { localTzzbHost } from "@/server/asset-source-plugins/tzzb-access";
import { redirectLoopbackIpToLocalhost, type PageSearchParams } from "@/server/auth/canonical-origin";
import { getServices } from "@/server/composition";
import { localTzzbSetup } from "./access";
import { TzzbConnection } from "@/ui/tzzb-account";
import { WorkbenchPage } from "@/ui/workbench-page";

export const dynamic = "force-dynamic";
export const metadata = { title: "同花顺 TZZB MCP · KanBan" };

export default async function TzzbAccountPage({ searchParams }: { searchParams: PageSearchParams }) {
  await redirectLoopbackIpToLocalhost("/asset-sources/tzzb", searchParams);
  const { mode, from } = await searchParams;
  if (!localTzzbHost(await headers()) || mode !== undefined) notFound();
  const services = getServices();
  if (!(await services.auth.currentSession())) return <LockedHome />;
  const setup = await localTzzbSetup(services.pluginManagement?.status());
  if (!setup) notFound();
  return (
    <WorkbenchPage className="page-workbench-destination page-asset-source-detail">
      <TzzbConnection {...setup} from={typeof from === "string" ? from : undefined} />
    </WorkbenchPage>
  );
}
