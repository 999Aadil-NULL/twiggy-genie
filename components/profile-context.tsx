"use client";
// The logged-in user's profile, loaded once by the (app) layout on the server, plus what they
// spent today (informational). After a change, router.refresh() re-renders the layout with
// the new values.
import { createContext, useContext, type ReactNode } from "react";
import type { ProfileView } from "@/lib/commerce/profile";

const ProfileContext = createContext<ProfileView | null>(null);
const SpentTodayContext = createContext<number>(0);

export function ProfileProvider({ profile, spentToday = 0, children }: { profile: ProfileView; spentToday?: number; children: ReactNode }) {
  return (
    <ProfileContext.Provider value={profile}>
      <SpentTodayContext.Provider value={spentToday}>{children}</SpentTodayContext.Provider>
    </ProfileContext.Provider>
  );
}

export function useProfile(): ProfileView {
  const profile = useContext(ProfileContext);
  if (!profile) throw new Error("useProfile outside ProfileProvider");
  return profile;
}

// ₹ total of today's non-cancelled orders (IST day). The budget itself is per order.
export function useSpentToday(): number {
  return useContext(SpentTodayContext);
}
