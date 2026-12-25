"use client";
// The trace's "Developer view" switch: off by default, remembered per user in localStorage, and
// shared by every trace on the page (flipping it on one message flips them all).
import { useCallback, useSyncExternalStore } from "react";

const CHANGE_EVENT = "genie-developer-view";

export function developerViewKey(userId: string): string {
  return `genie.developerView.${userId}`;
}

function subscribe(onChange: () => void) {
  window.addEventListener("storage", onChange); // other tabs
  window.addEventListener(CHANGE_EVENT, onChange); // this tab
  return () => {
    window.removeEventListener("storage", onChange);
    window.removeEventListener(CHANGE_EVENT, onChange);
  };
}

export function useDeveloperView(userId: string): [boolean, (on: boolean) => void] {
  const key = developerViewKey(userId);
  const on = useSyncExternalStore(subscribe, () => window.localStorage.getItem(key) === "1", () => false);
  const set = useCallback(
    (value: boolean) => {
      if (value) window.localStorage.setItem(key, "1");
      else window.localStorage.removeItem(key);
      window.dispatchEvent(new Event(CHANGE_EVENT));
    },
    [key],
  );
  return [on, set];
}
