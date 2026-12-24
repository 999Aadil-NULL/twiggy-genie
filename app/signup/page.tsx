"use client";
// Sign-up includes diet and allergens so a new user starts with a full profile (§8).
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { AuthCard, authErrorText, inputClass } from "@/components/auth-card";
import { AllergenChips, DietControl } from "@/components/profile-fields";
import { button } from "@/components/ui";
import { CITIES } from "@/lib/config";

export default function SignupPage() {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [diet, setDiet] = useState("veg");
  const [allergens, setAllergens] = useState<string[]>([]);

  async function onSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    setPending(true);
    const form = new FormData(event.currentTarget);
    const response = await fetch("/api/auth/signup", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name: form.get("name"),
        email: form.get("email"),
        password: form.get("password"),
        city: form.get("city"),
        diet,
        allergens,
      }),
    });
    setPending(false);
    if (response.ok) router.push("/chat");
    else setError(authErrorText((await response.json().catch(() => null))?.error));
  }

  return (
    <AuthCard
      title="Create your account"
      subtitle="Your diet and allergens are checked by the server on every order."
      footer={<>Already have an account? <Link href="/login" className="font-semibold text-paprika-dark hover:underline">Log in</Link></>}
    >
      <form onSubmit={onSubmit} className="flex flex-col gap-4">
        <label className="flex flex-col gap-1.5 text-sm font-medium">
          Name
          <input name="name" autoComplete="name" required className={inputClass} />
        </label>
        <label className="flex flex-col gap-1.5 text-sm font-medium">
          Email
          <input name="email" type="email" autoComplete="email" required className={inputClass} />
        </label>
        <label className="flex flex-col gap-1.5 text-sm font-medium">
          Password
          <input name="password" type="password" autoComplete="new-password" minLength={8} required aria-describedby="password-hint" className={inputClass} />
          <span id="password-hint" className="text-xs font-normal text-ink-muted">At least 8 characters.</span>
        </label>
        <label className="flex flex-col gap-1.5 text-sm font-medium">
          City
          <select name="city" defaultValue="Bengaluru" className={inputClass}>
            {CITIES.map((city) => (
              <option key={city}>{city}</option>
            ))}
          </select>
        </label>
        <fieldset>
          <legend className="mb-1.5 text-sm font-medium">Diet</legend>
          <DietControl name="diet" value={diet} onChange={setDiet} />
        </fieldset>
        <fieldset>
          <legend className="mb-1.5 text-sm font-medium">Allergens to avoid</legend>
          <AllergenChips selected={allergens} extra={[]} onToggle={(a) => setAllergens((list) => (list.includes(a) ? list.filter((x) => x !== a) : [...list, a]))} />
        </fieldset>
        {error ? <p role="alert" className="text-sm text-nonveg">{error}</p> : null}
        <button disabled={pending} className={`${button.primary} mt-1 w-full`}>{pending ? "Creating account…" : "Create account"}</button>
      </form>
    </AuthCard>
  );
}
