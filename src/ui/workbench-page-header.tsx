"use client";

import { createContext, useContext, type ReactNode } from "react";
import { createPortal } from "react-dom";

import { VibeLink } from "@/ui/vibe/vibe-button";
import { VibeIcon } from "@/ui/vibe/vibe-icon";
import { VibeTooltip } from "@/ui/vibe/vibe-tooltip";

export const WorkbenchActionSlot = createContext<HTMLDivElement | null>(null);

export function WorkbenchPageHeader({
  actions,
  actionsLabel,
  backLink,
  description,
  title,
  titleId,
}: {
  actions?: ReactNode;
  actionsLabel?: string;
  backLink?: { href: string; label: string };
  description?: ReactNode;
  title: string;
  titleId?: string;
}) {
  const slot = useContext(WorkbenchActionSlot);
  const controls = actions && (
    <div className="workbench-page-header__actions" aria-label={actionsLabel ?? "页面操作"} data-label="页面操作">
      {actions}
    </div>
  );
  if (slot) return <>
    <h1 className="portfolio-page-title" id={titleId}>{title}</h1>
    {createPortal(<>{description}{controls}</>, slot)}
  </>;
  return (
    <header className="workbench-page-header" data-testid="workbench-page-header">
      <div className="workbench-page-header__copy">
        {backLink ? (
          <div className="workbench-page-header__heading">
            <VibeTooltip label={backLink.label} side="right">
              <VibeLink
                aria-label={backLink.label}
                className="workbench-page-header__back"
                href={backLink.href}
                variant="outline"
              >
                <VibeIcon name="arrow-left" />
              </VibeLink>
            </VibeTooltip>
            <div className="workbench-page-header__title-copy">
              <h1 id={titleId}>{title}</h1>
            </div>
          </div>
        ) : (
          <>
            <h1 id={titleId}>{title}</h1>
          </>
        )}
        {description ? <p>{description}</p> : null}
      </div>
      {actions ? (
        <div className="workbench-page-header__control-rail">
          {controls}
        </div>
      ) : null}
    </header>
  );
}
