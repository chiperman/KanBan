"use client";

import { OWNER_LOCK_EVENT } from "@/shared/session-policy";
import { VibeButton } from "@/ui/vibe/vibe-button";
import { VibeIcon } from "@/ui/vibe/vibe-icon";

export function LogoutButton() {
  return (
    <VibeButton type="button" variant="text" hint="退出后需重新验证身份"
      onClick={() => window.dispatchEvent(new Event(OWNER_LOCK_EVENT))}>
      <VibeIcon name="logout" />退出登录
    </VibeButton>
  );
}
