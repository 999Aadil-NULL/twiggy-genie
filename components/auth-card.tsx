// UI_GUIDE.md §8: centred card on cream, logo on top.
import Link from "next/link";
import type { ReactNode } from "react";
import { Logo, card } from "./ui";

export function AuthCard({ title, subtitle, children, footer }: { title: string; subtitle: string; children: ReactNode; footer: ReactNode }) {
  return (
    <main className="flex min-h-dvh flex-col items-center justify-center px-6 py-12">
      <Link href="/" aria-label="Twiggy Genie home" className="mb-8 max-lg:inline-flex max-lg:min-h-11 max-lg:items-center">
        <Logo />
      </Link>
      <div className={`${card} w-full max-w-[440px] p-8`}>
        <h1 className="text-[24px]">{title}</h1>
        <p className="mb-6 mt-1 text-sm text-ink-muted">{subtitle}</p>
        {children}
      </div>
      <p className="mt-6 text-sm text-ink-muted">{footer}</p>
    </main>
  );
}

export const inputClass = "w-full rounded-[12px] border border-line bg-surface px-3 py-2 font-normal outline-none focus:border-paprika aria-[invalid=true]:border-nonveg";

// API error codes → what the user reads (inline, next to the form).
const AUTH_MESSAGES: Record<string, string> = {
  EMAIL_TAKEN: "That email already has an account. Log in instead.",
  UNAUTHORIZED: "Email or password is incorrect.",
  RATE_LIMITED: "Too many attempts. Wait a minute and try again.",
};

export function authErrorText(error: { code?: string; message?: string } | undefined): string {
  if (error?.code && AUTH_MESSAGES[error.code]) return AUTH_MESSAGES[error.code];
  return error?.message ?? "Something went wrong. Try again.";
}
