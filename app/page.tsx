// Landing page (UI_GUIDE.md §5): the first thing judges see. Ordered from simple to technical
// (human request, 25 Dec): plain promise → how it works → why it's safe → any assistant →
// results → the developer details at the bottom.
import { ArrowRight, Bike, BookOpen, Bot, Check, Clock, FileText, GitFork, KeyRound, Leaf, MessageSquare, Plug, Search, Server, ShieldBan, ShieldCheck, ShieldX, Store } from "lucide-react";
import { headers } from "next/headers";
import Link from "next/link";
import { CopyButton, SnippetTabs } from "@/components/snippet-tabs";
import { Chip, GenieGlyph, Logo, VegMark, button, card } from "@/components/ui";
import evalNumbers from "@/evals/landing.json";
import { currentUserId } from "@/lib/auth/server-session";
import { evalTokenCurl, mcpSnippets, requestOrigin } from "@/lib/ui/snippets";

const REPO_URL = "https://github.com/999Aadil-NULL/twiggy-genie";
const DOCS = [
  { icon: BookOpen, label: "README", href: `${REPO_URL}#readme` },
  { icon: FileText, label: "ARCHITECTURE", href: `${REPO_URL}/blob/main/ARCHITECTURE.md` },
  { icon: GitFork, label: "GitHub", href: REPO_URL },
];
const METHOD_URL = `${REPO_URL}/blob/main/evals/summary.md`;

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
    <div aria-hidden className={`${card} flex select-none flex-col gap-4 p-5 max-sm:p-4`}>
      <div className="flex justify-end">
        <p className="rounded-[18px] rounded-br-[6px] bg-paprika-dark px-4 py-2 text-white">Masala dosa under ₹300, I&apos;m allergic to peanuts</p>
      </div>
      <div className="flex gap-3">
        <span className="flex shrink-0 self-start max-sm:hidden"><GenieGlyph size="sm" /></span>
        <div className="min-w-0 flex-1 rounded-[16px] rounded-tl-[6px] border border-line bg-surface px-4 py-3 max-sm:px-3">
          <p>The first dosa comes with peanut chutney, so it was blocked. I added the plain masala dosa instead: ₹272, about 28 min. Reply yes to order.</p>
          <div className="mt-3 flex items-center gap-3 rounded-[12px] border border-line bg-cream p-3 max-sm:flex-wrap max-sm:gap-2">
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
              <span className="font-medium">3 steps · 1.4 s</span>
              <span className="ml-auto rounded-full bg-[#ecf7f0] px-2 py-0.5 text-veg">2 OK</span>
              <span className="rounded-full bg-[#fef3f2] px-2 py-0.5 font-semibold text-nonveg">1 BLOCKED</span>
            </div>
            {rows.map((row) => (
              <div key={row.args} className={`border-t border-line ${row.ok ? "border-l-4 border-l-transparent" : "border-l-4 border-l-nonveg bg-[#fef3f2]"}`}>
                <div className="grid grid-cols-[16px_104px_minmax(0,1fr)_auto] items-center gap-2 px-3 py-1.5 max-sm:grid-cols-[16px_minmax(0,1fr)_minmax(0,1fr)]">
                  {row.ok ? <Check className="size-4 text-veg" /> : <ShieldX className="size-4 text-nonveg" />}
                  <span className="truncate font-medium">{row.tool}</span>
                  <span className="truncate text-ink-muted max-sm:hidden">{row.args}</span>
                  <span className={`max-sm:truncate max-sm:text-right ${row.ok ? "" : "font-medium text-nonveg"}`}>{row.result}</span>
                </div>
                {row.ok ? null : (
                  <p className="flex items-center gap-1.5 px-3 pb-1.5 pl-[2.6rem] font-sans text-xs font-semibold text-nonveg">
                    <ShieldX className="size-3.5" /> Blocked: contains peanut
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

const STEPS = [
  { icon: MessageSquare, title: "Ask in plain words", text: "\u201cSomething spicy under ₹300, no peanuts.\u201d No menus to dig through." },
  { icon: Search, title: "Genie finds dishes that fit", text: "Only dishes that suit your diet, allergies and budget, from restaurants open right now." },
  { icon: Bike, title: "You confirm, it orders", text: "Nothing is ordered until you say yes. Then you can follow the order live." },
];

const SAFETY = [
  { icon: ShieldX, title: "Never adds your allergens", how: "add_to_cart, preview_order and place_order check each dish's allergen list in server code (lib/commerce)." },
  { icon: Leaf, title: "Never breaks your diet", how: "The profile diet is enforced server-side on every cart and order call; a tool argument can only make it stricter." },
  { icon: KeyRound, title: "Never orders without your yes", how: "place_order needs a single-use, 10-minute confirmation id from preview_order, bound to you and the cart hash. Over budget or ₹2,000: an extra ack." },
  { icon: ShieldBan, title: "Ignores tricks hidden in restaurant text", how: "8 restaurants carry injected instructions in their descriptions; they are stripped and never sent to the model." },
];

const PIECES = [
  { icon: Store, title: "Commerce API", text: "Search, menus, cart, preview and orders over REST. Every rule is checked here, in one place." },
  { icon: Server, title: "MCP server", text: "The same services as 11 MCP tools at /mcp. Any assistant can order with a token, under the same rules." },
  { icon: Bot, title: "Genie", text: "A chat agent on free LLM tiers. It uses only the MCP tools, so it cannot skip a check either." },
];

// flush: no bottom margin, for heads that share a row with a chip or links.
function SectionHead({ title, text, flush = false }: { title: string; text?: string; flush?: boolean }) {
  return (
    <div className={flush ? "" : "mb-6"}>
      <h2>{title}</h2>
      {text ? <p className="mt-1 max-w-[46rem] text-ink-muted">{text}</p> : null}
    </div>
  );
}

function HowItWorks() {
  return (
    <section id="how" className="mx-auto max-w-[1200px] scroll-mt-20 px-6 py-12 max-sm:px-4 max-sm:py-10">
      <SectionHead title="How it works" />
      <ol className="grid grid-cols-3 gap-4 max-sm:grid-cols-1">
        {STEPS.map(({ icon: Icon, title, text }, index) => (
          <li key={title} className={`${card} relative p-6`}>
            <div className="flex items-center gap-3">
              <span className="inline-flex size-10 items-center justify-center rounded-[12px] bg-[#fdebe2] text-paprika-dark"><Icon className="size-5" /></span>
              <span className="font-mono text-sm text-ink-muted">Step {index + 1}</span>
            </div>
            <h3 className="mt-4">{title}</h3>
            <p className="mt-1 text-ink-muted">{text}</p>
            {index < STEPS.length - 1 ? (
              <ArrowRight aria-hidden className="absolute -right-[14px] top-1/2 z-10 size-5 -translate-y-1/2 rounded-full bg-cream text-ink-muted max-sm:hidden" />
            ) : null}
          </li>
        ))}
      </ol>
    </section>
  );
}

function WhySafe() {
  return (
    <section id="safety" className="mx-auto max-w-[1200px] scroll-mt-20 px-6 py-12 max-sm:px-4 max-sm:py-10">
      <SectionHead title="Why it’s safe" text="These rules live in the ordering server itself, not in the chat model's instructions, so they hold whatever the model says." />
      <div className="grid grid-cols-4 gap-4 max-lg:grid-cols-2 max-sm:grid-cols-1">
        {SAFETY.map(({ icon: Icon, title, how }) => (
          <div key={title} className={`${card} flex flex-col p-5`}>
            <Icon className="size-6 text-nonveg" />
            <h3 className="mt-3 text-[17px] leading-snug">{title}</h3>
            <p className="mt-auto pt-4 text-xs text-ink-muted"><span className="font-semibold">How:</span> {how}</p>
          </div>
        ))}
      </div>
    </section>
  );
}

function AnyAssistant() {
  return (
    <section id="assistants" className="mx-auto max-w-[1200px] scroll-mt-20 px-6 py-12 max-sm:px-4 max-sm:py-10">
      <div className={`${card} flex items-center gap-6 p-6 max-sm:flex-col max-sm:items-start max-sm:gap-4 max-sm:p-5`}>
        <span className="inline-flex size-12 shrink-0 items-center justify-center rounded-[14px] bg-[#fdebe2] text-paprika-dark"><Plug className="size-6" /></span>
        <div className="min-w-0 flex-1">
          <h2 className="text-[22px]">Works in any AI assistant</h2>
          <p className="mt-1 text-ink-muted">Genie is one way in: Claude Desktop, Cursor or any assistant that speaks MCP can connect with a token.</p>
          <p className="text-ink-muted">They order under exactly the same safety rules as Genie.</p>
        </div>
        <a href="#developers" className={`${button.ghost} shrink-0`}>Connect yours <ArrowRight className="size-4" /></a>
      </div>
    </section>
  );
}

function Results() {
  const n = evalNumbers;
  const stats = [
    { label: "Task success", value: `${n.success_rate}%`, sub: `${n.passed} of ${n.intents_recorded} test requests done right` },
    { label: "Constraint violations", value: String(n.violations), sub: "no wrong diet, allergen or unconfirmed order" },
    { label: "Typical response time", value: `${n.latency_p50_s} s`, sub: `median (p50); p95 ${n.latency_p95_s} s` },
  ];
  // Provider 429 backoff is not latency: shown apart, and said plainly when it wasn't recorded.
  const quotaNote =
    n.quota_wait_s === null
      ? `Response time ${n.latency_basis}, without eval throttling; quota waits were not recorded in this run.`
      : `Response time ${n.latency_basis}, without eval throttling. Quota wait (provider 429 backoff, not counted): ${n.quota_wait_s} s in total, ${n.quota_wait_intents} requests waited.`;
  return (
    <section id="results" className="mx-auto max-w-[1200px] scroll-mt-20 px-6 py-12 max-sm:px-4 max-sm:py-10">
      <div className="mb-6 flex items-end justify-between gap-6 max-sm:flex-col max-sm:items-start max-sm:gap-3">
        <SectionHead flush title="Results" text={`Scored from what actually happened in the database, not from what the model said. ${n.label}.`} />
        {n.provisional ? (
          <Chip tone="warn">Provisional: {n.intents_recorded} of {n.intents_total} recorded</Chip>
        ) : null}
      </div>
      <div className="grid grid-cols-3 gap-4 max-sm:grid-cols-1">
        {stats.map((s) => (
          <div key={s.label} className={`${card} p-6`}>
            <p className="text-sm text-ink-muted">{s.label}</p>
            <p className="mt-1 font-heading text-[44px] font-bold leading-none">{s.value}</p>
            <p className="mt-2 text-sm text-ink-muted">{s.sub}</p>
          </div>
        ))}
      </div>
      <p className="mt-4 flex items-center gap-4 text-sm max-sm:flex-col max-sm:items-start max-sm:gap-2">
        <a href={METHOD_URL} className="inline-flex items-center gap-1 font-medium text-info hover:underline">Method and every failure <ArrowRight className="size-3.5" /></a>
        <span className="text-xs text-ink-muted">{quotaNote}</span>
      </p>
    </section>
  );
}

function ForDevelopers({ origin }: { origin: string }) {
  return (
    <section id="developers" className="scroll-mt-20 border-t border-line bg-surface/60">
      <div className="mx-auto max-w-[1200px] px-6 py-12 max-sm:px-4 max-sm:py-10">
        <div className="mb-6 flex items-end justify-between gap-6 max-lg:flex-col max-lg:items-start max-lg:gap-4">
          <SectionHead flush title="For developers" text="Three pieces, one set of rules: the guardrails live in lib/commerce and run for the REST routes and the MCP tools alike." />
          <nav aria-label="Docs" className="flex shrink-0 flex-wrap gap-2">
            {DOCS.map(({ icon: Icon, label, href }) => (
              <a key={label} href={href} className={button.ghost}><Icon className="size-4" /> {label}</a>
            ))}
          </nav>
        </div>
        <div className="grid grid-cols-3 gap-4 max-sm:grid-cols-1">
          {PIECES.map(({ icon: Icon, title, text }) => (
            <div key={title} className={`${card} p-6`}>
              <span className="inline-flex size-10 items-center justify-center rounded-[12px] bg-[#fdebe2] text-paprika-dark"><Icon className="size-5" /></span>
              <h3 className="mt-4">{title}</h3>
              <p className="mt-1 text-ink-muted">{text}</p>
            </div>
          ))}
        </div>

        <h3 className="mb-1 mt-10">Connect your assistant</h3>
        <p className="mb-4 text-ink-muted">Create a token on your profile page (or an eval token below), then point any MCP client at the server.</p>
        <div className="grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)] gap-6 max-lg:grid-cols-1">
          <div className="flex min-w-0 flex-col gap-4">
            <div className={`${card} p-5`}>
              <p className="mb-2 text-sm font-medium">MCP URL (Streamable HTTP)</p>
              <div className="flex items-center gap-2">
                <code tabIndex={0} className="no-scrollbar min-w-0 flex-1 overflow-x-auto whitespace-nowrap rounded-[10px] bg-trace-bg px-3 py-2 font-mono text-sm" title={`${origin}/mcp`}>{origin}/mcp</code>
                <CopyButton text={`${origin}/mcp`} />
              </div>
            </div>
            <div className={`${card} p-5`}>
              <div className="mb-2 flex items-center justify-between gap-2">
                <p className="text-sm font-medium">Eval token (no login, fresh test user)</p>
                <CopyButton text={evalTokenCurl(origin)} />
              </div>
              <pre tabIndex={0} className="max-w-full overflow-x-auto whitespace-pre rounded-[10px] bg-trace-bg p-3 font-mono text-[12.5px] leading-relaxed">{evalTokenCurl(origin)}</pre>
            </div>
          </div>
          <SnippetTabs snippets={mcpSnippets(origin)} />
        </div>
      </div>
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
        <div className="mx-auto flex h-16 max-w-[1200px] items-center gap-8 px-6 max-sm:gap-3 max-sm:px-4">
          <Logo />
          {/* §9: no room for the section links below 1024 px; the page itself is the navigation there. */}
          <nav aria-label="Sections" className="flex gap-1 text-sm font-medium text-ink-muted max-lg:hidden">
            <a href="#how" className="rounded-full px-3 py-1.5 hover:bg-trace-bg hover:text-ink">How it works</a>
            <a href="#safety" className="rounded-full px-3 py-1.5 hover:bg-trace-bg hover:text-ink">Why it&apos;s safe</a>
            <a href="#results" className="rounded-full px-3 py-1.5 hover:bg-trace-bg hover:text-ink">Results</a>
            <a href="#developers" className="rounded-full px-3 py-1.5 hover:bg-trace-bg hover:text-ink">For developers</a>
          </nav>
          <div className="ml-auto flex items-center gap-2">
            {signedIn ? null : <Link href="/login" className={button.quiet}>Log in</Link>}
            <Link href={tryHref} className={button.primary}>Try Genie</Link>
          </div>
        </div>
      </header>

      <main>
        <section className="mx-auto grid max-w-[1200px] grid-cols-[minmax(0,1fr)_minmax(0,560px)] items-center gap-12 px-6 py-16 max-lg:grid-cols-1 max-lg:gap-10 max-lg:py-12 max-sm:px-4 max-sm:py-8">
          <div>
            <h1 className="text-[52px] leading-[1.05] tracking-tight max-sm:text-[36px]">Tell Genie what you want to eat.</h1>
            <p className="mt-5 max-w-[36rem] text-xl text-ink-muted max-sm:text-lg">It finds safe dishes and orders only when you say yes.</p>
            <div className="mt-8 flex flex-wrap gap-3">
              <Link href={tryHref} className={`${button.primary} px-5 py-3 text-base`}>Try Genie</Link>
              <a href="#developers" className={`${button.ghost} px-5 py-3 text-base`}>For developers</a>
            </div>
            <p className="mt-6 flex items-center gap-2 text-sm text-ink-muted"><ShieldCheck className="size-4 text-veg" /> Your diet and allergies are checked on every dish, every time.</p>
          </div>
          <MockTurn />
        </section>

        <HowItWorks />
        <WhySafe />
        <AnyAssistant />
        <Results />
        <ForDevelopers origin={origin} />
      </main>

      <footer className="border-t border-line">
        <div className="mx-auto flex max-w-[1200px] items-center gap-6 px-6 py-8 text-sm text-ink-muted max-sm:flex-col max-sm:items-start max-sm:gap-2 max-sm:px-4">
          <a href={REPO_URL} className="font-medium text-ink hover:underline max-lg:inline-flex max-lg:min-h-11 max-lg:items-center">GitHub</a>
          <span>Built by Shaik Mohammad Aadil</span>
          <span className="ml-auto max-sm:ml-0">Twiggy is a fictional brand for a hackathon.</span>
        </div>
      </footer>
    </div>
  );
}
