"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { ALLERGENS, DIETS } from "@/lib/commerce/diet";
import type { ProfileView } from "@/lib/commerce/profile";
import { CITIES } from "@/lib/config";

type TokenRow = { id: string; label: string | null; created_at: string; revoked_at: string | null };

export default function ProfilePage() {
  const router = useRouter();
  const [profile, setProfile] = useState<ProfileView | null>(null);
  const [tokens, setTokens] = useState<TokenRow[]>([]);
  const [newToken, setNewToken] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  const load = useCallback(async () => {
    const response = await fetch("/api/profile");
    if (response.status === 401) return router.push("/login");
    setProfile(await response.json());
    setTokens((await (await fetch("/api/tokens")).json()).tokens);
  }, [router]);

  useEffect(() => {
    load();
  }, [load]);

  async function saveProfile(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const response = await fetch("/api/profile", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name: form.get("name"),
        diet: form.get("diet"),
        city: form.get("city"),
        allergens: form.getAll("allergens"),
        default_budget: Number(form.get("default_budget")),
        address: {
          label: form.get("address_label"),
          lat: Number(form.get("lat")),
          lng: Number(form.get("lng")),
        },
      }),
    });
    const body = await response.json();
    if (response.ok) {
      setProfile(body);
      setMessage("Saved.");
    } else setMessage(body.error?.message ?? "Could not save.");
  }

  async function mint() {
    const response = await fetch("/api/tokens", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ label: "web" }),
    });
    setNewToken((await response.json()).token);
    await load();
  }

  async function revoke(id: string) {
    await fetch(`/api/tokens?id=${id}`, { method: "DELETE" });
    await load();
  }

  async function logout() {
    await fetch("/api/auth/logout", { method: "POST" });
    router.push("/login");
  }

  if (!profile) return <main className="p-8">Loading…</main>;

  return (
    <main className="mx-auto flex max-w-xl flex-col gap-8 p-8">
      <div className="flex items-center justify-between">
        <h1 className="text-2xl font-bold">Your profile</h1>
        <div className="flex gap-4 text-sm">
          <Link href="/chat" className="underline">Chat with Genie</Link>
          <button onClick={logout} className="underline">Log out</button>
        </div>
      </div>

      {/* key={...} resets the form's default values after each save */}
      <form key={JSON.stringify(profile)} onSubmit={saveProfile} className="flex flex-col gap-3">
        <p className="text-sm text-gray-500">{profile.email}</p>
        <label className="flex flex-col gap-1 text-sm">
          Name
          <input name="name" defaultValue={profile.name ?? ""} className="rounded border p-2" />
        </label>
        <label className="flex flex-col gap-1 text-sm">
          Diet
          <select name="diet" defaultValue={profile.diet} className="rounded border p-2">
            {DIETS.map((diet) => (
              <option key={diet}>{diet}</option>
            ))}
          </select>
        </label>
        <fieldset className="text-sm">
          <legend className="mb-1">Allergies</legend>
          <div className="flex flex-wrap gap-3">
            {/* Also list stored allergens outside the dataset (e.g. "sesame") so saving never drops them. */}
            {[...new Set([...ALLERGENS, ...profile.allergens])].map((allergen) => (
              <label key={allergen} className="flex items-center gap-1">
                <input
                  type="checkbox"
                  name="allergens"
                  value={allergen}
                  defaultChecked={profile.allergens.includes(allergen)}
                />
                {allergen}
              </label>
            ))}
          </div>
        </fieldset>
        <label className="flex flex-col gap-1 text-sm">
          City
          <select name="city" defaultValue={profile.city} className="rounded border p-2">
            {CITIES.map((city) => (
              <option key={city}>{city}</option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-1 text-sm">
          Default budget (₹)
          <input
            name="default_budget"
            type="number"
            min={1}
            defaultValue={profile.default_budget}
            className="rounded border p-2"
          />
        </label>
        <fieldset className="flex flex-col gap-2 text-sm">
          <legend className="mb-1">Delivery address (only editable here)</legend>
          <input name="address_label" defaultValue={profile.address.label ?? ""} className="rounded border p-2" />
          <div className="flex gap-2">
            <input name="lat" type="number" step="any" defaultValue={profile.address.lat ?? ""} className="w-1/2 rounded border p-2" />
            <input name="lng" type="number" step="any" defaultValue={profile.address.lng ?? ""} className="w-1/2 rounded border p-2" />
          </div>
        </fieldset>
        {message && <p className="text-sm">{message}</p>}
        <button className="rounded bg-black p-2 text-white">Save</button>
      </form>

      <section className="flex flex-col gap-3">
        <h2 className="text-xl font-semibold">MCP tokens</h2>
        <button onClick={mint} className="self-start rounded border px-3 py-1 text-sm">
          Create token
        </button>
        {newToken && (
          <p className="break-all rounded bg-yellow-100 p-2 font-mono text-sm">
            {newToken}
            <br />
            <span className="font-sans">Copy it now: it will not be shown again.</span>
          </p>
        )}
        <ul className="flex flex-col gap-2 text-sm">
          {tokens.map((token) => (
            <li key={token.id} className="flex items-center justify-between rounded border p-2">
              <span>
                {token.label ?? "(no label)"} · {new Date(token.created_at).toLocaleString()}
                {token.revoked_at && " · revoked"}
              </span>
              {!token.revoked_at && (
                <button onClick={() => revoke(token.id)} className="text-red-600 underline">
                  Revoke
                </button>
              )}
            </li>
          ))}
        </ul>
      </section>
    </main>
  );
}
