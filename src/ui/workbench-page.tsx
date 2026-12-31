import type { ReactNode } from "react";

import type { AssetRefreshRegistration } from "@/ui/asset-refresh-provider";
import { SessionGuard } from "@/ui/session-guard";
import { WorkbenchShell } from "@/ui/workbench-shell";

type WorkbenchProps = {
  children: ReactNode;
  className?: string;
  currentDay?: string;
  mainClassName?: string;
  portfolioToolbar?: boolean;
  refreshEnabled?: boolean;
  refreshRegistration?: AssetRefreshRegistration;
};

export function WorkbenchPage(props: WorkbenchProps) {
  return <SessionGuard><WorkbenchFrame {...props} /></SessionGuard>;
}

export function WorkbenchFrame({
  children,
  className = "page-workbench-destination",
  currentDay,
  mainClassName,
  portfolioToolbar,
  refreshEnabled = false,
  refreshRegistration,
}: WorkbenchProps) {
  return (
    <WorkbenchShell portfolioToolbar={portfolioToolbar} currentDay={currentDay} refreshEnabled={refreshEnabled} refreshRegistration={refreshRegistration}>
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
