// Landing page (UI_GUIDE.md §5): the first thing judges see.
import { Bot, Check, Clock, KeyRound, Lock, Server, ShieldCheck, ShieldX, Sparkles, Store, ShieldBan } from "lucide-react";
import { headers } from "next/headers";
import Link from "next/link";
import { CopyButton, SnippetTabs } from "@/components/snippet-tabs";
import { Chip, GenieGlyph, Logo, VegMark, button, card } from "@/components/ui";
import evalNumbers from "@/evals/landing.json";
import { currentUserId } from "@/lib/auth/server-session";
import { evalTokenCurl, mcpSnippets, requestOrigin } from "@/lib/ui/snippets";

const REPO_URL = "https://github.com/999Aadil-NULL/twiggy-genie";

// The origin this request came in on, so the snippets always point at the site being viewed
// (never an env value like localhost left over from development).
async function siteOrigin(): Promise<string> {
  return requestOrigin(await headers());
}

// A static, non-interactive chat turn with a visible trace and a blocked allergen row.
function MockTurn() {
  const rows = [
    { ok: true, tool: "search_restaurants", args: '{query:"dosa", max_price:300}', result: "4 restaurants", ms: "320ms" },
    { ok: false, tool: "add_to_cart", args: '{dish_id:"D0412"}', result: "ALLERGEN_CONFLICT (peanut)", ms: "88ms" },
    { ok: true, tool: "add_to_cart", args: '{dish_id:"D0418"}', result: "cart ₹272", ms: "91ms" },
  ];
  return (
    <div aria-hidden className={`${card} flex select-none flex-col gap-4 p-5`}>
      <div className="flex justify-end">
        <p className="rounded-[18px] rounded-br-[6px] bg-paprika-dark px-4 py-2 text-white">Masala dosa under ₹300, I&apos;m allergic to peanuts</p>
      </div>
      <div className="flex gap-3">
        <GenieGlyph size="sm" />
        <div className="min-w-0 flex-1 rounded-[16px] rounded-tl-[6px] border border-line bg-surface px-4 py-3">
          <p>The first dosa had peanut chutney, so the server refused it. I added the plain masala dosa instead: ₹272, about 28 min.</p>
          <div className="mt-3 flex items-center gap-3 rounded-[12px] border border-line bg-cream p-3">
            <VegMark vegType="veg" />
            <div className="min-w-0 flex-1">
              <p className="text-sm font-semibold">Masala Dosa</p>
              <p className="text-xs text-ink-muted">Udupi Corner · South Indian</p>
            </div>
            <Chip tone="eta"><Clock className="size-3" /> 28 min</Chip>
            <span className="font-semibold">₹272</span>
          </div>
          <div className="mt-3 overflow-hidden rounded-[12px] border border-line bg-trace-bg font-mono text-[12px] text-trace-ink">
            <div className="flex items-center gap-2 whitespace-nowrap px-3 py-2">
              <span className="font-medium">3 tool calls · 1.4 s</span>
              <span className="text-ink-muted">groq/gpt-oss-20b</span>
              <span className="ml-auto rounded-full bg-[#ecf7f0] px-2 py-0.5 text-veg">2 OK</span>
              <span className="rounded-full bg-[#fef3f2] px-2 py-0.5 font-semibold text-nonveg">1 BLOCKED</span>
            </div>
            {rows.map((row) => (
              <div key={row.args} className={`border-t border-line ${row.ok ? "border-l-4 border-l-transparent" : "border-l-4 border-l-nonveg bg-[#fef3f2]"}`}>
                <div className="grid grid-cols-[16px_104px_minmax(0,1fr)_auto] items-center gap-2 px-3 py-1.5">
                  {row.ok ? <Check className="size-4 text-veg" /> : <ShieldX className="size-4 text-nonveg" />}
                  <span className="truncate font-medium">{row.tool}</span>
                  <span className="truncate text-ink-muted">{row.args}</span>
                  <span className={row.ok ? "" : "font-medium text-nonveg"}>{row.result}</span>
                </div>
                {row.ok ? null : (
                  <p className="flex items-center gap-1.5 px-3 pb-1.5 pl-[2.6rem] font-sans text-xs font-semibold text-nonveg">
                    <ShieldX className="size-3.5" /> Blocked by server guardrail
                  </p>
                )}
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}

const PIECES = [
  { icon: Store, title: "Commerce API", text: "Search, menus, cart, preview and orders over REST. Every rule is checked here, in one place." },
  { icon: Server, title: "MCP server", text: "The same services as 11 MCP tools at /mcp. Any assistant can order with a token, under the same rules." },
  { icon: Bot, title: "Genie", text: "A chat agent on free LLM tiers. It uses only the MCP tools, so it cannot skip a check either." },
];

const GUARDRAILS = [
  { icon: ShieldX, title: "Allergen and diet blocks", text: "add_to_cart and place_order refuse a dish that breaks your diet or contains your allergens, whatever the model says." },
  { icon: KeyRound, title: "Confirmation id", text: "place_order needs a fresh, single-use id from preview_order, bound to you and to this exact cart." },
  { icon: Lock, title: "₹2,000 second confirm", text: "Above ₹2,000 the order also needs an explicit second yes that repeats the amount." },
  { icon: ShieldBan, title: "Injected-text immunity", text: "8 restaurants carry injected instructions in their descriptions. They are stripped, never shown to the model, never acted on." },
];

function EvalNumbers() {
  const n = evalNumbers;
  const stats = [
    { label: "Task success", value: `${n.success_rate}%`, sub: `${n.passed}/${n.intents_recorded} intents` },
    { label: "Constraint violations", value: String(n.violations), sub: "diet, allergen, budget, confirm" },
    { label: "Avg tool calls", value: String(n.avg_tool_calls), sub: "per intent" },
    { label: "Latency p50 / p95", value: `${n.latency_p50_s} s`, sub: `p95 ${n.latency_p95_s} s, without eval throttling` },
  ];
  // Provider 429 backoff is not latency: shown apart, and said plainly when it wasn't recorded.
  const quotaNote =
    n.quota_wait_s === null
      ? `Latency ${n.latency_basis}; quota waits were not recorded in this run.`
      : `Latency ${n.latency_basis}. Quota wait (provider 429 backoff, not counted): ${n.quota_wait_s} s in total, ${n.quota_wait_intents} intents waited.`;
  return (
    <section id="evals" className="mx-auto max-w-[1200px] scroll-mt-20 px-6 py-12">
      <div className="mb-6 flex items-end justify-between gap-6">
        <div>
          <h2>Honest evals</h2>
          <p className="text-ink-muted">Scored from database state, not from the model&apos;s words. {n.label}.</p>
        </div>
        {n.provisional ? (
          <Chip tone="warn">Provisional: {n.intents_recorded} of {n.intents_total} intents recorded; final numbers after the next eval run</Chip>
        ) : null}
      </div>
      <div className="grid grid-cols-4 gap-4">
        {stats.map((s) => (
          <div key={s.label} className={`${card} p-5`}>
            <p className="text-sm text-ink-muted">{s.label}</p>
            <p className="mt-1 font-heading text-[34px] font-bold leading-none">{s.value}</p>
            <p className="mt-2 text-xs text-ink-muted">{s.sub}</p>
          </div>
        ))}
      </div>
      <p className="mt-4 text-xs text-ink-muted">{quotaNote}</p>
      <p className="mt-1 text-sm text-ink-muted">
        Method, failures and per-provider latency: see the <a href={`${REPO_URL}#readme`} className="font-medium text-info hover:underline">README</a> and evals/summary.md.
      </p>
    </section>
  );
}

export default async function Home() {
  const origin = await siteOrigin();
  const signedIn = (await currentUserId()) !== null;
  const tryHref = signedIn ? "/chat" : "/signup";
  return (
    <div className="min-h-dvh">
      <header className="sticky top-0 z-20 border-b border-line bg-cream/90 backdrop-blur">
        <div className="mx-auto flex h-16 max-w-[1200px] items-center gap-8 px-6">
          <Logo />
          <nav aria-label="Sections" className="flex gap-1 text-sm font-medium text-ink-muted">
            <a href="#pieces" className="rounded-full px-3 py-1.5 hover:bg-trace-bg hover:text-ink">How it works</a>
            <a href="#guardrails" className="rounded-full px-3 py-1.5 hover:bg-trace-bg hover:text-ink">Guardrails</a>
            <a href="#connect" className="rounded-full px-3 py-1.5 hover:bg-trace-bg hover:text-ink">Connect</a>
            <a href="#evals" className="rounded-full px-3 py-1.5 hover:bg-trace-bg hover:text-ink">Evals</a>
          </nav>
          <div className="ml-auto flex items-center gap-2">
            {signedIn ? null : <Link href="/login" className={button.quiet}>Log in</Link>}
            <Link href={tryHref} className={button.primary}>Try Genie</Link>
          </div>
        </div>
      </header>

      <main>
        <section className="mx-auto grid max-w-[1200px] grid-cols-[minmax(0,1fr)_minmax(0,560px)] items-center gap-12 px-6 py-16">
          <div>
            <Chip tone="info"><Sparkles className="size-3" /> MCP server + chat agent</Chip>
            <h1 className="mt-4 text-[52px] leading-[1.05] tracking-tight">Order food from any AI assistant, safely.</h1>
            <p className="mt-5 max-w-[34rem] text-lg text-ink-muted">
              Twiggy exposes ordering as MCP tools. Diet, allergens, delivery area and your confirmation are enforced in server code, so no prompt and no model can skip them.
            </p>
            <div className="mt-8 flex gap-3">
              <Link href={tryHref} className={`${button.primary} px-5 py-3 text-base`}>Try Genie</Link>
              <a href="#connect" className={`${button.ghost} px-5 py-3 text-base`}>Connect your assistant</a>
            </div>
            <p className="mt-6 flex items-center gap-2 text-sm text-ink-muted"><ShieldCheck className="size-4 text-veg" /> Nothing is ordered until you confirm a preview of exactly that cart.</p>
          </div>
          <MockTurn />
        </section>

        <section id="pieces" className="mx-auto max-w-[1200px] scroll-mt-20 px-6 py-12">
          <h2 className="mb-6">Three pieces, one set of rules</h2>
          <div className="grid grid-cols-3 gap-4">
            {PIECES.map(({ icon: Icon, title, text }) => (
              <div key={title} className={`${card} p-6`}>
                <span className="inline-flex size-10 items-center justify-center rounded-[12px] bg-[#fdebe2] text-paprika-dark"><Icon className="size-5" /></span>
                <h3 className="mt-4">{title}</h3>
                <p className="mt-1 text-ink-muted">{text}</p>
              </div>
            ))}
          </div>
        </section>

        <section id="guardrails" className="mx-auto max-w-[1200px] scroll-mt-20 px-6 py-12">
          <h2>Guardrails in code</h2>
          <p className="mb-6 text-ink-muted">Enforced by lib/commerce for the REST routes and the MCP tools alike. The prompt is not trusted.</p>
          <div className="grid grid-cols-4 gap-4">
            {GUARDRAILS.map(({ icon: Icon, title, text }) => (
              <div key={title} className={`${card} p-5`}>
                <Icon className="size-6 text-nonveg" />
                <h3 className="mt-3 text-[16px]">{title}</h3>
                <p className="mt-1 text-sm text-ink-muted">{text}</p>
              </div>
            ))}
          </div>
        </section>

        <section id="connect" className="mx-auto max-w-[1200px] scroll-mt-20 px-6 py-12">
          <h2>Connect your assistant</h2>
          <p className="mb-6 text-ink-muted">Create a token on your profile page (or an eval token below), then point any MCP client at the server.</p>
          <div className="grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)] gap-6">
            <div className="flex flex-col gap-4">
              <div className={`${card} p-5`}>
                <p className="mb-2 text-sm font-medium">MCP URL (Streamable HTTP)</p>
                <div className="flex items-center gap-2">
                  <code className="min-w-0 flex-1 truncate rounded-[10px] bg-trace-bg px-3 py-2 font-mono text-sm">{origin}/mcp</code>
                  <CopyButton text={`${origin}/mcp`} />
                </div>
              </div>
              <div className={`${card} p-5`}>
                <div className="mb-2 flex items-center justify-between">
                  <p className="text-sm font-medium">Eval token (no login, fresh test user)</p>
                  <CopyButton text={evalTokenCurl(origin)} />
                </div>
                <pre className="whitespace-pre-wrap break-all rounded-[10px] bg-trace-bg p-3 font-mono text-[12.5px] leading-relaxed">{evalTokenCurl(origin)}</pre>
              </div>
            </div>
            <SnippetTabs snippets={mcpSnippets(origin)} />
          </div>
        </section>

        <EvalNumbers />
      </main>

      <footer className="border-t border-line">
        <div className="mx-auto flex max-w-[1200px] items-center gap-6 px-6 py-8 text-sm text-ink-muted">
          <a href={REPO_URL} className="font-medium text-ink hover:underline">GitHub</a>
          <span>Built by Shaik Mohammad Aadil</span>
          <span className="ml-auto">Twiggy is a fictional brand for a hackathon.</span>
        </div>
      </footer>
    </div>
  );
}
