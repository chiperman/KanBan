import { useSyncExternalStore } from "react";

function viewportQuery(query: string) {
  function subscribe(onChange: () => void) {
    const media = window.matchMedia(query);
    media.addEventListener("change", onChange);
    return () => media.removeEventListener("change", onChange);
  }
  return function useViewportQuery() {
    return useSyncExternalStore(subscribe, () => window.matchMedia(query).matches, () => false);
  };
}

export const useNarrowViewport = viewportQuery("(max-width: 639px)");
export const useCompactToolbar = viewportQuery("(max-width: 1023px)");
