import { headers } from "next/headers";
import type { ReactNode } from "react";
import type { WorkbenchSource } from "@/domain/asset-sources";
import { localTzzbPage } from "@/server/asset-source-plugins/tzzb-access";
import { tzzbTarget } from "@/domain/tzzb-holdings";
import { TzzbDisplay } from "@/ui/tzzb-display";

/** Called only after owner authentication. The first render uses the same
 * in-memory view as subsequent reads, without requesting the broker again. */
export async function withLocalTzzb(sources: WorkbenchSource[], children: ReactNode) {
  if (!localTzzbPage(await headers())) return children;
  const target = tzzbTarget(sources);
  if (!target) return children;
  const { localTzzbSync } = await import("@/server/asset-source-plugins/tzzb-sync");
  const connection = localTzzbSync();
  await connection.ready;
  if (!localTzzbPage(await headers())) return children;
  const initial = connection.status();
  return <TzzbDisplay target={{ id: target.id, accountId: target.accountId }} initial={initial}>
    {children}
  </TzzbDisplay>;
}
