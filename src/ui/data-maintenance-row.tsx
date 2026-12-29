"use client";

import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from "@ui-sdk/react/collapsible";
import { useRef, type ReactNode } from "react";
import { useSettingDisclosure } from "@/ui/use-setting-disclosure";

import { VibeIcon } from "@/ui/vibe/vibe-icon";
import { VibeStatusTag } from "@/ui/vibe/vibe-data-instrument";

export function DataMaintenanceRow({ id, title, summary, tone, children }: {
  id: string;
  title: string;
  summary: string;
  tone?: "error" | "warning";
  children: ReactNode;
}) {
  const trigger = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useSettingDisclosure(id, trigger);

  return <Collapsible
    render={<section />}
    id={id}
    aria-label={title}
    className="data-maintenance-row"
    open={open}
    onOpenChange={setOpen}
  >
    <h2>
      <CollapsibleTrigger ref={trigger} className="data-maintenance-row__trigger">
        <span>{title}</span>
        {tone ? <VibeStatusTag tone={tone}>{summary}</VibeStatusTag> : <span>{summary}</span>}
        <VibeIcon name="chevron" />
      </CollapsibleTrigger>
    </h2>
    <CollapsiblePanel className="data-maintenance-row__content">{children}</CollapsiblePanel>
  </Collapsible>;
}
