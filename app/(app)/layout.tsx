// App shell for logged-in pages (UI_GUIDE.md §3): top bar + constraint bar, profile loaded
// once on the server and shared with client components.
import { redirect } from "next/navigation";
import type { ReactNode } from "react";
import { ConstraintBar } from "@/components/constraint-bar";
import { ProfileProvider } from "@/components/profile-context";
import { TopBar } from "@/components/top-bar";
import { currentUserId } from "@/lib/auth/server-session";
import { spentToday } from "@/lib/commerce/orders";
import { getProfile } from "@/lib/commerce/profile";

export default async function AppLayout({ children }: { children: ReactNode }) {
  const userId = await currentUserId();
  if (!userId) redirect("/login");
  const [profile, spent] = await Promise.all([getProfile(userId), spentToday(userId)]);
  return (
    <ProfileProvider profile={profile} spentToday={spent}>
      <TopBar />
      <ConstraintBar />
      {children}
    </ProfileProvider>
  );
}
