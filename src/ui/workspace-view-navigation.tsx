import { VibeLink } from "@/ui/vibe/vibe-button";

export function WorkspaceViewNavigation({ label, items, current, appearance = "buttons" }: {
  label: string;
  items: readonly { href: string; label: string }[];
  current: string;
  appearance?: "buttons" | "tabs";
}) {
  return <nav aria-label={label} className="workspace-view-navigation">
    {items.map(item => {
      const active = item.href === current;
      return <VibeLink key={item.href} href={item.href}
        aria-current={active ? "page" : undefined}
        variant={appearance === "tabs" ? "tab" : active ? "primary" : "outline"}>{item.label}</VibeLink>;
    })}
  </nav>;
}
