"use client";
// True while a CSS media query matches. The server (and the first client render) assume
// desktop, which is what the CSS shows before hydration anyway (UI_GUIDE §9 breakpoints).
import { useCallback, useSyncExternalStore } from "react";

export const DESKTOP_QUERY = "(min-width: 1024px)";
export const PHONE_QUERY = "(max-width: 639.98px)";

export function useMediaQuery(query: string, serverValue: boolean): boolean {
  const subscribe = useCallback(
    (onChange: () => void) => {
      const list = window.matchMedia(query);
      list.addEventListener("change", onChange);
      return () => list.removeEventListener("change", onChange);
    },
    [query],
  );
  return useSyncExternalStore(subscribe, () => window.matchMedia(query).matches, () => serverValue);
}
