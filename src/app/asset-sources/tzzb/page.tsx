import { headers } from "next/headers";
import { notFound } from "next/navigation";

import { LockedHome } from "@/app/locked-home";
import { localTzzbHost, localTzzbPage, localTzzbManualOnly } from "@/server/asset-source-plugins/tzzb-access";
import { redirectLoopbackIpToLocalhost, type PageSearchParams } from "@/server/auth/canonical-origin";
import { getServices } from "@/server/composition";
import { readProfitColorScheme } from "@/server/workbench-pages";
import { tzzbTarget } from "@/domain/tzzb-holdings";
import { TzzbAccount } from "@/ui/tzzb-account";
import { WorkbenchPage } from "@/ui/workbench-page";
import { localTzzbEntry } from "./access";

export const dynamic = "force-dynamic";
export const metadata = { title: "同花顺 · KanBan" };

export default async function TzzbAccountPage({ searchParams }: { searchParams: PageSearchParams }) {
  await redirectLoopbackIpToLocalhost("/asset-sources/tzzb", searchParams);
  const { mode, from } = await searchParams;
  if (!localTzzbHost(await headers()) || mode !== undefined) notFound();
  const services = getServices();
  if (!(await services.auth.currentSession())) return <LockedHome />;
  if (!localTzzbPage(await headers())) notFound();
  const [sources, scheme, entry] = await Promise.all([
    services.assetSources.list(),
    readProfitColorScheme(),
    from === "new" || from === "new-source" ? localTzzbEntry(services.pluginManagement?.status()) : undefined,
  ]);
  return (
    <WorkbenchPage>
      <TzzbAccount
        showSetupWhileLoading={entry?.manage === false}
        manualOnly={localTzzbManualOnly()}
        scheme={scheme}
        targetId={tzzbTarget(sources)?.id}
      />
    </WorkbenchPage>
  );
}
