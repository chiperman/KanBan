import { VibeLink } from "@/ui/vibe/vibe-button";

export function WorkspaceViewNavigation({ label, items, current }: {
  label: string;
  items: readonly { href: string; label: string }[];
  current: string;
}) {
  return <nav aria-label={label} className="workspace-view-navigation vibe-segmented">
    {items.map(item => {
      const active = item.href === current;
      return <VibeLink key={item.href} href={item.href}
        aria-current={active ? "page" : undefined}
        className="vibe-segmented__item" variant="text" size="compact">{item.label}</VibeLink>;
    })}
  </nav>;
}
