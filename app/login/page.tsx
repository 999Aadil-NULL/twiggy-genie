"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { AuthCard, authErrorText, inputClass } from "@/components/auth-card";
import { button } from "@/components/ui";

export default function LoginPage() {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  async function onSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    setPending(true);
    const form = new FormData(event.currentTarget);
    const response = await fetch("/api/auth/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: form.get("email"), password: form.get("password") }),
    });
    setPending(false);
    if (response.ok) router.push("/chat");
    else setError(authErrorText((await response.json().catch(() => null))?.error));
  }

  return (
    <AuthCard
      title="Welcome back"
      subtitle="Log in to order with Genie or manage your MCP tokens."
      footer={<>New here? <Link href="/signup" className="font-semibold text-paprika-dark hover:underline">Create an account</Link></>}
    >
      <form onSubmit={onSubmit} className="flex flex-col gap-4" noValidate={false}>
        <label className="flex flex-col gap-1.5 text-sm font-medium">
          Email
          <input name="email" type="email" autoComplete="email" required aria-invalid={!!error} className={inputClass} />
        </label>
        <label className="flex flex-col gap-1.5 text-sm font-medium">
          Password
          <input name="password" type="password" autoComplete="current-password" required aria-invalid={!!error} className={inputClass} />
        </label>
        {error ? <p role="alert" className="text-sm text-nonveg">{error}</p> : null}
        <button disabled={pending} className={`${button.primary} mt-1 w-full`}>{pending ? "Logging in…" : "Log in"}</button>
      </form>
    </AuthCard>
  );
}
