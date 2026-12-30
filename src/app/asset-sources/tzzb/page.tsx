import { headers } from "next/headers";
import { notFound } from "next/navigation";

import { LockedHome } from "@/app/locked-home";
import { localPreviewEnabled, localTzzbManualOnly } from "@/server/asset-source-plugins/tzzb-client";
import { redirectLoopbackIpToLocalhost, type PageSearchParams } from "@/server/auth/canonical-origin";
import { getServices } from "@/server/composition";
import { readProfitColorScheme } from "@/server/workbench-pages";
import { tzzbTarget } from "@/domain/tzzb-holdings";
import { TzzbAccount } from "@/ui/tzzb-account";
import { WorkbenchPage } from "@/ui/workbench-page";

export const dynamic = "force-dynamic";
export const metadata = { title: "同花顺 · KanBan" };

export default async function TzzbAccountPage({ searchParams }: { searchParams: PageSearchParams }) {
  await redirectLoopbackIpToLocalhost("/asset-sources/tzzb", searchParams);
  if (!localPreviewEnabled(await headers()) || (await searchParams).mode !== undefined) notFound();
  const services = getServices();
  if (!(await services.auth.currentSession())) return <LockedHome />;
  const [sources, scheme] = await Promise.all([services.assetSources.list(), readProfitColorScheme()]);
  return (
    <WorkbenchPage>
      <TzzbAccount manualOnly={localTzzbManualOnly()} scheme={scheme} matched={!!tzzbTarget(sources)} />
    </WorkbenchPage>
  );
}
