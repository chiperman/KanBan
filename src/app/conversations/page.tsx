import { redirect } from "next/navigation";
import { redirectLoopbackIpToLocalhost, type PageSearchParams } from "@/server/auth/canonical-origin";
import { getServices } from "@/server/composition";
import { AssistantOutlet } from "@/ui/assistant/root";
import { WorkbenchPage } from "@/ui/workbench-page";

export const dynamic = "force-dynamic";

export default async function Conversations({ searchParams }: { searchParams: PageSearchParams }) {
  await redirectLoopbackIpToLocalhost("/conversations", searchParams);
  if ((await getServices().auth.currentSession()) === null) redirect("/");
  return <WorkbenchPage mainClassName="assistant-page">
    <AssistantOutlet history />
  </WorkbenchPage>;
}
