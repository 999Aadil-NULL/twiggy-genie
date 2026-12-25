"use client";
// UI_GUIDE.md §3: top bar (64 px) with nav, city switch and account menu.
// §9: below 640 px the logo is the glyph only and the city switch moves into the account menu.
import { ChevronDown, LogOut, MapPin, User } from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useState } from "react";
import { CITIES } from "@/lib/config";
import { Logo } from "./ui";
import { useProfile } from "./profile-context";

const NAV = [
  { href: "/chat", label: "Chat" },
  { href: "/orders", label: "Orders" },
  { href: "/profile", label: "Profile" },
];

function initials(name: string | null, email: string | null): string {
  const source = name?.trim() || email || "?";
  return source.split(/\s+/).slice(0, 2).map((word) => word[0]?.toUpperCase()).join("");
}

function CitySwitch({ className = "" }: { className?: string }) {
  const profile = useProfile();
  const router = useRouter();
  const [saving, setSaving] = useState(false);
  async function change(city: string) {
    setSaving(true);
    // The profile is the only place the delivery address changes (MASTER_GUIDE §0.5):
    // a new city moves the address to that city's centre.
    await fetch("/api/profile", { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ city }) });
    setSaving(false);
    router.refresh();
  }
  return (
    // max-lg:py-0: on touch screens the select itself is 44 px tall (globals.css), so the pill is too.
    <label className={`relative inline-flex items-center gap-1.5 rounded-full border border-line bg-surface py-1.5 pl-3 pr-8 text-sm font-medium max-lg:py-0 ${className}`} title="Delivery city. Changing it moves your address to the city centre.">
      <MapPin aria-hidden className="size-4 text-paprika" />
      <span className="sr-only">Delivery city</span>
      <select
        value={profile.city}
        disabled={saving}
        onChange={(event) => change(event.target.value)}
        className="appearance-none bg-transparent pr-1 outline-none"
      >
        {CITIES.map((city) => (
          <option key={city}>{city}</option>
        ))}
      </select>
      <ChevronDown aria-hidden className="pointer-events-none absolute right-2.5 size-4 text-ink-muted" />
    </label>
  );
}

function AccountMenu() {
  const profile = useProfile();
  const router = useRouter();
  async function logout() {
    await fetch("/api/auth/logout", { method: "POST" });
    router.push("/login");
  }
  return (
    <details className="relative">
      <summary
        aria-label="Account menu"
        className="flex size-9 list-none items-center justify-center rounded-full bg-ink text-sm font-semibold text-white [&::-webkit-details-marker]:hidden"
      >
        {initials(profile.name, profile.email)}
      </summary>
      <div className="absolute right-0 z-30 mt-2 w-56 rounded-[12px] border border-line bg-surface p-1 shadow-soft">
        <div className="px-3 py-2 text-sm">
          <div className="truncate font-semibold">{profile.name ?? "Signed in"}</div>
          <div className="truncate text-ink-muted">{profile.email}</div>
        </div>
        <div className="px-2 pb-2 sm:hidden">
          <CitySwitch className="w-full" />
        </div>
        <Link href="/profile" className="flex items-center gap-2 rounded-[8px] px-3 py-2 text-sm hover:bg-trace-bg max-lg:min-h-11">
          <User aria-hidden className="size-4" /> Profile and MCP access
        </Link>
        <button onClick={logout} className="flex w-full items-center gap-2 rounded-[8px] px-3 py-2 text-left text-sm hover:bg-trace-bg">
          <LogOut aria-hidden className="size-4" /> Log out
        </button>
      </div>
    </details>
  );
}

export function TopBar() {
  const pathname = usePathname();
  return (
    <header className="sticky top-0 z-20 h-16 border-b border-line bg-surface">
      <div className="flex h-full items-center gap-8 px-6 max-sm:gap-3 max-sm:px-4">
        <Link href="/" aria-label="Twiggy Genie home" className="max-lg:inline-flex max-lg:min-h-11 max-lg:min-w-11 max-lg:items-center">
          <Logo compact />
        </Link>
        <nav aria-label="Main" className="flex items-center gap-1">
          {NAV.map((item) => {
            const active = pathname === item.href || pathname.startsWith(item.href + "/");
            return (
              <Link
                key={item.href}
                href={item.href}
                aria-current={active ? "page" : undefined}
                className={`rounded-full px-3.5 py-1.5 text-sm font-medium max-lg:inline-flex max-lg:min-h-11 max-lg:items-center max-sm:px-3 ${active ? "bg-ink text-white" : "text-ink-muted hover:bg-trace-bg hover:text-ink"}`}
              >
                {item.label}
              </Link>
            );
          })}
        </nav>
        <div className="ml-auto flex items-center gap-3">
          <CitySwitch className="max-sm:hidden" />
          <AccountMenu />
        </div>
      </div>
    </header>
  );
}
