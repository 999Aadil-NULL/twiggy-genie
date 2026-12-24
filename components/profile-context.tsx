"use client";
// The logged-in user's profile, loaded once by the (app) layout on the server.
// After a profile change, router.refresh() re-renders the layout with the new values.
import { createContext, useContext, type ReactNode } from "react";
import type { ProfileView } from "@/lib/commerce/profile";

const ProfileContext = createContext<ProfileView | null>(null);

export function ProfileProvider({ profile, children }: { profile: ProfileView; children: ReactNode }) {
  return <ProfileContext.Provider value={profile}>{children}</ProfileContext.Provider>;
}

export function useProfile(): ProfileView {
  const profile = useContext(ProfileContext);
  if (!profile) throw new Error("useProfile outside ProfileProvider");
  return profile;
}
