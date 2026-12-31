"use client";

import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from "@ui-sdk/react/collapsible";
import type { ComponentProps, ReactNode } from "react";

type VibeDisclosureProps = Pick<ComponentProps<typeof Collapsible>, "className" | "defaultOpen"> & {
  children: ReactNode;
  summary: ReactNode;
  "data-testid"?: string;
};

export function VibeDisclosure({ children, summary, ...rootProps }: VibeDisclosureProps) {
  return (
    <Collapsible {...rootProps}>
      <CollapsibleTrigger className="vibe-disclosure__trigger">
        <span className="vibe-disclosure__arrow" aria-hidden="true" />
        {summary}
      </CollapsibleTrigger>
      <CollapsiblePanel className="vibe-disclosure__panel" keepMounted>{children}</CollapsiblePanel>
    </Collapsible>
  );
}
