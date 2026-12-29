import { getServices } from "@/server/composition";
import { readLongbridgeSubscription } from "@/server/longbridge-subscription";
import { SessionGuard } from "@/ui/session-guard";
import { WorkbenchFrame, type WorkbenchProps } from "./workbench-frame";

export async function WorkbenchPage(props: WorkbenchProps) {
  const { version } = await readLongbridgeSubscription(getServices().assetSources);
  return <SessionGuard><WorkbenchFrame {...props} realtimeVersion={version} /></SessionGuard>;
}
