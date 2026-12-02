import { useSyncExternalStore } from "react";

const narrowViewport = "(max-width: 639px)";

function subscribe(onChange: () => void) {
  const media = window.matchMedia(narrowViewport);
  media.addEventListener("change", onChange);
  return () => media.removeEventListener("change", onChange);
}

function getSnapshot() {
  return window.matchMedia(narrowViewport).matches;
}

function getServerSnapshot() {
  return false;
}

export function useNarrowViewport() {
  return useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
}
