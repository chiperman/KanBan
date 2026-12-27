"use client";

import { OWNER_LOCK_EVENT } from "@/shared/session-policy";
import { VibeButton } from "@/ui/vibe/vibe-button";
import { VibeIcon } from "@/ui/vibe/vibe-icon";
import { VibeTooltip } from "@/ui/vibe/vibe-tooltip";

export function LogoutButton() {
  return (
    <VibeTooltip align="end" label="退出后需重新验证身份" side="bottom">
      <VibeButton type="button" variant="text" onClick={() => window.dispatchEvent(new Event(OWNER_LOCK_EVENT))}>
        <VibeIcon name="logout" />退出登录
      </VibeButton>
    </VibeTooltip>
  );
}
