export function restoreFocusAfterOutsidePress(trigger: HTMLElement | null) {
  if (!trigger) return;
  window.requestAnimationFrame(() => {
    const active = document.activeElement;
    if (trigger.isConnected && (
      !(active instanceof HTMLElement) ||
      active === document.body ||
      !active.isConnected ||
      active.tabIndex < 0
    )) trigger.focus({ preventScroll: true });
  });
}
