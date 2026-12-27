import { useId, useRef, useState, type ReactNode } from "react";
import { VibeButton } from "./vibe/vibe-button";

export function PortfolioChoices({ label, current, action, children }: {
  label: string;
  current: string;
  action: ReactNode;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const id = useId();
  function close() {
    setOpen(false);
    trigger.current?.focus();
  }
  return <>
    <div className="portfolio-choices-heading">
      <h2 className="portfolio-choices-title">{label}</h2>
      <VibeButton ref={trigger} type="button" className="portfolio-choices-toggle" variant="text"
        aria-controls={id} aria-expanded={open} onClick={() => setOpen(!open)}>
        <span>{current}</span><span>{open ? "收起" : "切换" + label}</span>
      </VibeButton>
      {action}
    </div>
    <div id={id} className="portfolio-choices" data-open={open || undefined}
      onKeyDown={event => {
        if (open && event.key === "Escape") {
          event.stopPropagation();
          close();
        }
      }}
      onClick={event => {
        if (open && event.target instanceof Element && event.target.closest(".portfolio-choice")) close();
      }}>
      {children}
    </div>
  </>;
}
