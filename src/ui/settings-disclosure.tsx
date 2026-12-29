"use client";

import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from "@ui-sdk/react/collapsible";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { VibeIcon } from "./vibe/vibe-icon";

function targetsDisclosure(trigger: HTMLButtonElement | null) {
  const hash = window.location.hash;
  if (!hash || !trigger) return false;
  return hash === "#" + trigger.id + "-details" || trigger.contains(document.getElementById(hash.slice(1)));
}

export function SettingsDisclosure({ id, title, summary, children, className, "data-testid": testId }: {
  id: string;
  title: string;
  summary?: ReactNode;
  children: ReactNode;
  className?: string;
  "data-testid"?: string;
}) {
  const trigger = useRef<HTMLButtonElement>(null);
  // 首次展开才挂载备份列表。之后收起仍保留预演、文件选择和在途操作。
  const [state, setState] = useState<"initial" | "open" | "closed">("initial");
  useEffect(() => {
    function follow() {
      if (!targetsDisclosure(trigger.current)) return;
      setState("open");
      trigger.current?.focus({ preventScroll: true });
      trigger.current?.scrollIntoView({ block: "start" });
    }
    follow();
    window.addEventListener("hashchange", follow);
    return () => window.removeEventListener("hashchange", follow);
  }, [id]);

  return (
    <Collapsible
      className={["settings-disclosure", className].filter(Boolean).join(" ")}
      data-testid={testId}
      open={state === "open"}
      onOpenChange={next => {
        setState(next ? "open" : "closed");
        if (!next && targetsDisclosure(trigger.current)) {
          window.history.replaceState(window.history.state, "", window.location.pathname + window.location.search);
        }
      }}
    >
      <CollapsibleTrigger className="settings-row" id={id} ref={trigger}>
        <span>{title}</span>
        <span className="settings-row__value">{summary}</span>
        <VibeIcon name="chevron" still />
      </CollapsibleTrigger>
      <CollapsiblePanel id={id + "-details"} className="settings-disclosure__body" keepMounted>
        {state !== "initial" && children}
      </CollapsiblePanel>
    </Collapsible>
  );
}
