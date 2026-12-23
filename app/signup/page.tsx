"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { ALLERGENS, DIETS } from "@/lib/commerce/diet";
import { CITIES } from "@/lib/config";

export default function SignupPage() {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [allergens, setAllergens] = useState<string[]>([]);

  function toggleAllergen(allergen: string) {
    setAllergens((current) =>
      current.includes(allergen) ? current.filter((a) => a !== allergen) : [...current, allergen],
    );
  }

  async function onSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    const form = new FormData(event.currentTarget);
    const response = await fetch("/api/auth/signup", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name: form.get("name"),
        email: form.get("email"),
        password: form.get("password"),
        city: form.get("city"),
        diet: form.get("diet"),
        allergens,
      }),
    });
    if (response.ok) router.push("/profile");
    else setError((await response.json()).error?.message ?? "Sign-up failed.");
  }

  return (
    <main className="mx-auto max-w-md p-8">
      <h1 className="mb-6 text-2xl font-bold">Create your account</h1>
      <form onSubmit={onSubmit} className="flex flex-col gap-4">
        <input name="name" placeholder="Name" required className="rounded border p-2" />
        <input name="email" type="email" placeholder="Email" required className="rounded border p-2" />
        <input
          name="password"
          type="password"
          placeholder="Password (8+ characters)"
          minLength={8}
          required
          className="rounded border p-2"
        />
        <label className="flex flex-col gap-1 text-sm">
          City
          <select name="city" className="rounded border p-2">
            {CITIES.map((city) => (
              <option key={city}>{city}</option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-1 text-sm">
          Diet
          <select name="diet" className="rounded border p-2">
            {DIETS.map((diet) => (
              <option key={diet}>{diet}</option>
            ))}
          </select>
        </label>
        <fieldset className="text-sm">
          <legend className="mb-1">Allergies</legend>
          <div className="flex flex-wrap gap-3">
            {ALLERGENS.map((allergen) => (
              <label key={allergen} className="flex items-center gap-1">
                <input
                  type="checkbox"
                  checked={allergens.includes(allergen)}
                  onChange={() => toggleAllergen(allergen)}
                />
                {allergen}
              </label>
            ))}
          </div>
        </fieldset>
        {error && <p className="text-sm text-red-600">{error}</p>}
        <button className="rounded bg-black p-2 text-white">Sign up</button>
      </form>
      <p className="mt-4 text-sm">
        Already have an account? <Link href="/login" className="underline">Log in</Link>
      </p>
    </main>
  );
}
