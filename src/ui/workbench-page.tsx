import type { ReactNode } from "react";

import type { AssetRefreshRegistration } from "@/ui/asset-refresh-provider";
import { SessionGuard } from "@/ui/session-guard";
import { WorkbenchShell } from "@/ui/workbench-shell";

export function WorkbenchPage({
  children,
  className = "page-workbench-destination",
  mainClassName,
  refreshEnabled = false,
  refreshRegistration,
}: {
  children: ReactNode;
  className?: string;
  mainClassName?: string;
  refreshEnabled?: boolean;
  refreshRegistration?: AssetRefreshRegistration;
}) {
  return (
    <SessionGuard>
      <WorkbenchShell refreshEnabled={refreshEnabled} refreshRegistration={refreshRegistration}>
        <div className={`page ${className}`}>
          <a className="skip-link" href="#main-content">
            跳到主要内容
          </a>
          <main className={mainClassName} id="main-content">
            {children}
          </main>
        </div>
      </WorkbenchShell>
    </SessionGuard>
  );
}
