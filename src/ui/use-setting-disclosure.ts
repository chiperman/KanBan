"use client";

import { useEffect, useState, type RefObject } from "react";

/** 设置页可从快捷命令、同步提示或浏览器历史直接定位到对应内容。 */
export function useSettingDisclosure(id?: string, trigger?: RefObject<HTMLButtonElement | null>) {
  const [open, setOpen] = useState(false);

  useEffect(() => {
    if (!id) return;
    function followLink() {
      if (window.location.hash !== "#" + id) return;
      trigger?.current?.focus({ preventScroll: true });
      setOpen(true);
    }
    followLink();
    window.addEventListener("hashchange", followLink);
    return () => window.removeEventListener("hashchange", followLink);
  }, [id, trigger]);

  function change(next: boolean) {
    setOpen(next);
    if (!next && id && window.location.hash === "#" + id) {
      window.history.replaceState(window.history.state, "", window.location.pathname + window.location.search);
    }
  }

  return [open, change] as const;
}
