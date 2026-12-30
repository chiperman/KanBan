import { withLocalTzzb } from "../asset-sources/tzzb/current";
import { redirect } from "next/navigation";
import { redirectLoopbackIpToLocalhost, type PageSearchParams } from "@/server/auth/canonical-origin";
import { getServices } from "@/server/composition";
import { readPortfolio } from "@/server/portfolio";
import { PortfolioWorkspace } from "@/ui/portfolio-workspace";

export const dynamic = "force-dynamic";

export default async function PerformancePage({ searchParams }: { searchParams: PageSearchParams }) {
  await redirectLoopbackIpToLocalhost("/performance", searchParams);
  const services = getServices();
  const session = await services.auth.currentSession();
  if (session === null) redirect("/");
  const data = await readPortfolio(services, session, "performance", await searchParams);
  return withLocalTzzb(data.sources, <PortfolioWorkspace data={data} />);
}
