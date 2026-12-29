import type { ReactNode } from "react";

import type { AssetRefreshRegistration } from "@/ui/asset-refresh-provider";
import { RealtimeScope } from "./use-longbridge-realtime";
import { WorkbenchShell } from "@/ui/workbench-shell";

export type WorkbenchProps = {
  children: ReactNode;
  className?: string;
  currentDay?: string;
  mainClassName?: string;
  refreshEnabled?: boolean;
  refreshRegistration?: AssetRefreshRegistration;
};

export function WorkbenchFrame({
  realtimeVersion,
  children,
  className = "page-workbench-destination",
  currentDay,
  mainClassName,
  refreshEnabled = false,
  refreshRegistration,
}: WorkbenchProps & { realtimeVersion: string }) {
  return (
    <WorkbenchShell currentDay={currentDay} refreshEnabled={refreshEnabled} refreshRegistration={refreshRegistration}>
      <RealtimeScope version={realtimeVersion} />
      <div className={`page ${className}`}>
        <a className="skip-link" href="#main-content">
          跳到主要内容
        </a>
        <main className={mainClassName} id="main-content">
          {children}
        </main>
      </div>
    </WorkbenchShell>
  );
}
