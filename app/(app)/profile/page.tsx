"use client";
// UI_GUIDE.md §6: profile form (left) and MCP access (right). The profile is the only
// place the delivery address can change (MASTER_GUIDE §0.5).
import { KeyRound, TriangleExclamationPoint } from "lucide-react";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { AllergenChips, DietControl } from "@/components/profile-fields";
import { useProfile, useSpentToday } from "@/components/profile-context";
import { CopyButton, SnippetTabs } from "@/components/snippet-tabs";
import { button, card, inr } from "@/components/ui";
import { CITIES } from "@/lib/config";
import { mcpSnippets } from "@/lib/ui/snippets";

type TokenRow = { id: string; label: string | null; created_at: string; last_used_at: string | null; revoked_at: string | null };

const field = "w-full rounded-[12px] border border-line bg-surface px-3 py-2 outline-none focus:border-paprika";
const when = (iso: string | null) => (iso ? new Date(iso).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" }) : "never");

function ProfileForm() {
  const profile = useProfile();
  const spent = useSpentToday();
  const router = useRouter();
  const [diet, setDiet] = useState<string>(profile.diet);
  const [allergens, setAllergens] = useState<string[]>(profile.allergens);
  const [city, setCity] = useState(profile.city);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);

  async function save(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const label = String(form.get("address_label") ?? "").trim();
    const patch: Record<string, unknown> = {
      name: form.get("name"),
      diet,
      allergens,
      city,
      default_budget: Number(form.get("default_budget")),
    };
    // A new city moves the address to that city's centre (server rule), so the label is only
    // sent when the city stays the same.
    if (city === profile.city && label && label !== profile.address.label && profile.address.lat !== null && profile.address.lng !== null) {
      patch.address = { label, lat: profile.address.lat, lng: profile.address.lng };
    }
    const response = await fetch("/api/profile", { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(patch) });
    const body = await response.json().catch(() => null);
    setMessage(response.ok ? { ok: true, text: "Saved. Genie uses these on your next message." } : { ok: false, text: body?.error?.message ?? "Could not save." });
    if (response.ok) router.refresh(); // re-reads the profile for the top bar and constraint bar
  }

  return (
    <form onSubmit={save} className={`${card} flex flex-col gap-5 p-6`}>
      <div>
        <h2>Profile</h2>
        <p className="text-sm text-ink-muted">{profile.email}</p>
      </div>
      <label className="flex flex-col gap-1.5 text-sm font-medium">
        Name
        <input name="name" required defaultValue={profile.name ?? ""} className={`${field} font-normal`} />
      </label>
      <div className="grid grid-cols-2 gap-4">
        <label className="flex flex-col gap-1.5 text-sm font-medium">
          City
          <select value={city} onChange={(event) => setCity(event.target.value)} className={`${field} font-normal`}>
            {CITIES.map((c) => (
              <option key={c}>{c}</option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-1.5 text-sm font-medium">
          Budget per order (₹)
          <input name="default_budget" type="number" min={1} max={100000} required defaultValue={profile.default_budget} aria-describedby="spent-today" className={`${field} font-normal`} />
          <span id="spent-today" className="text-xs font-normal text-ink-muted">Spent today {inr(spent)} (for information; each order is checked on its own).</span>
        </label>
      </div>
      <label className="flex flex-col gap-1.5 text-sm font-medium">
        Delivery address label
        <input name="address_label" defaultValue={profile.address.label ?? ""} disabled={city !== profile.city} className={`${field} font-normal disabled:opacity-60`} />
        <span className="text-xs font-normal text-ink-muted">
          {city !== profile.city ? `Changing the city moves your address to the centre of ${city}.` : "Only editable here: no assistant or tool can change your address."}
        </span>
      </label>
      <fieldset className="flex flex-col gap-1.5">
        <legend className="mb-1.5 text-sm font-medium">Diet</legend>
        <DietControl name="diet" value={diet} onChange={setDiet} />
      </fieldset>
      <fieldset className="flex flex-col gap-1.5">
        <legend className="mb-1.5 text-sm font-medium">Allergens to avoid</legend>
        <AllergenChips
          selected={allergens}
          extra={profile.allergens}
          onToggle={(a) => setAllergens((list) => (list.includes(a) ? list.filter((x) => x !== a) : [...list, a]))}
        />
      </fieldset>
      <div className="flex items-center gap-3">
        <button className={button.primary}>Save profile</button>
        {message ? <p role="status" className={`text-sm ${message.ok ? "text-veg" : "text-nonveg"}`}>{message.text}</p> : null}
      </div>
    </form>
  );
}

function McpAccess() {
  const [tokens, setTokens] = useState<TokenRow[]>([]);
  const [fresh, setFresh] = useState<string | null>(null);
  const [label, setLabel] = useState("");
  const [origin, setOrigin] = useState("");

  const load = useCallback(async () => {
    const response = await fetch("/api/tokens");
    if (response.ok) setTokens((await response.json()).tokens);
  }, []);
  useEffect(() => {
    setOrigin(window.location.origin);
    load();
  }, [load]);

  async function create() {
    const response = await fetch("/api/tokens", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(label.trim() ? { label: label.trim() } : {}) });
    if (response.ok) setFresh((await response.json()).token);
    setLabel("");
    await load();
  }
  async function revoke(id: string) {
    await fetch(`/api/tokens?id=${id}`, { method: "DELETE" });
    await load();
  }

  // Genie mints a token per chat turn and revokes it at the end; those are not listed one by one.
  const activeTokens = tokens.filter((t) => !t.revoked_at);
  const revokedCount = tokens.length - activeTokens.length;

  return (
    <section id="mcp" aria-label="MCP access" className={`${card} flex scroll-mt-28 flex-col gap-5 p-6`}>
      <div>
        <h2 className="flex items-center gap-2"><KeyRound aria-hidden className="size-5 text-paprika" /> MCP access</h2>
        <p className="text-sm text-ink-muted">Connect any MCP client (Claude, Cursor, Inspector) to order as you. The same server-side guardrails apply.</p>
      </div>
      <div className="flex gap-2">
        <label htmlFor="token-label" className="sr-only">Token label</label>
        <input id="token-label" value={label} onChange={(e) => setLabel(e.target.value)} placeholder="Label, e.g. Cursor laptop" maxLength={100} className={field} />
        <button type="button" onClick={create} className={`${button.primary} shrink-0`}>Create token</button>
      </div>
      {fresh ? (
        <div className="flex flex-col gap-2 rounded-[12px] border border-turmeric bg-[#fdf0dc] p-3">
          <p className="flex items-center gap-1.5 text-sm font-semibold text-[#5c3805]">
            <TriangleExclamationPoint aria-hidden className="size-4" /> Shown once. Copy it now: it is stored only as a hash.
          </p>
          <div className="flex items-center gap-2">
            <code tabIndex={0} className="no-scrollbar min-w-0 flex-1 overflow-x-auto whitespace-nowrap rounded-[8px] bg-surface px-3 py-2 font-mono text-sm">{fresh}</code>
            <CopyButton text={fresh} />
          </div>
        </div>
      ) : null}
      {origin ? <SnippetTabs snippets={mcpSnippets(origin, fresh ?? undefined)} /> : null}
      <div>
        <h3 className="mb-2 text-[15px]">Your tokens</h3>
        {activeTokens.length === 0 ? (
          <p className="text-sm text-ink-muted">No active tokens.</p>
        ) : (
          <table className="w-full text-left text-sm">
            <thead className="text-xs uppercase tracking-wide text-ink-muted">
              <tr>
                <th className="pb-2 font-medium">Label</th>
                <th className="pb-2 font-medium">Created</th>
                <th className="pb-2 font-medium">Last used</th>
                <th className="pb-2" />
              </tr>
            </thead>
            <tbody>
              {activeTokens.map((t) => (
                <tr key={t.id} className="border-t border-line">
                  <td className="max-w-[10rem] truncate py-2 pr-2" title={t.label ?? undefined}>{t.label ?? "(no label)"}</td>
                  <td className="py-2 pr-2 text-ink-muted">{when(t.created_at)}</td>
                  <td className="py-2 pr-2 text-ink-muted">{when(t.last_used_at)}</td>
                  <td className="py-2 text-right">
                    <button type="button" onClick={() => revoke(t.id)} className="text-sm font-medium text-nonveg hover:underline">Revoke</button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        {revokedCount > 0 ? <p className="mt-2 text-xs text-ink-muted">{revokedCount} revoked token{revokedCount === 1 ? "" : "s"} hidden (Genie uses a fresh token per chat turn).</p> : null}
      </div>
    </section>
  );
}

export default function ProfilePage() {
  return (
    <main className="mx-auto grid max-w-[1200px] grid-cols-1 items-start gap-6 px-6 py-8 max-sm:px-4 max-sm:py-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
      <ProfileForm />
      <McpAccess />
    </main>
  );
}
