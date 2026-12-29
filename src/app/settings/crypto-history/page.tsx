import { redirect } from "next/navigation";
import { shanghaiDay } from "@/domain/daily-asset-snapshots";
import { getServices } from "@/server/composition";
import { redirectLoopbackIpToLocalhost, type PageSearchParams } from "@/server/auth/canonical-origin";
import { CryptoHistoryWorkspace } from "@/ui/crypto-history/workspace";
import { WorkbenchPage } from "@/ui/workbench-page";
import "./history.css";

export const dynamic = "force-dynamic";

export default async function CryptoHistoryPage({ searchParams }: { searchParams: PageSearchParams }) {
  await redirectLoopbackIpToLocalhost("/settings/crypto-history", searchParams);
  const services = getServices();
  if (!await services.auth.currentSession()) redirect("/");
  if (!services.cryptoHistory) redirect("/settings?view=data");
  const today = shanghaiDay(services.clock.now());
  return <WorkbenchPage mainClassName="crypto-history">
    <CryptoHistoryWorkspace currentDay={today} />
  </WorkbenchPage>;
}
