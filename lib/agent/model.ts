// Free-tier LLM fallback chain (MASTER_GUIDE §2 "LLM budget").
// LLM_CHAIN = "google:<model>,groq:<model>,openrouter:<model>" (ids live only in env).
// Each model call (one agent step) tries providers in order: on a quota error it retries
// once (honouring retry-after), then moves to the next provider for that call.
import { createGoogle } from "@ai-sdk/google";
import { createGroq } from "@ai-sdk/groq";
import { createOpenAICompatible } from "@ai-sdk/openai-compatible";
import { APICallError } from "ai";

export const PROVIDERS = ["google", "groq", "openrouter"] as const;
export type ProviderName = (typeof PROVIDERS)[number];
export type ChainEntry = { provider: ProviderName; modelId: string; label: string };

// The model interface every provider implements (LanguageModelV4), taken from one of them.
export type Model = ReturnType<ReturnType<typeof createGroq>>;
type CallOptions = Parameters<Model["doStream"]>[0];

export const QUOTA_MESSAGE =
  "Genie is out of free AI quota right now; the MCP server and ordering API still work.";
const MAX_RETRY_WAIT_MS = 8_000; // longer waits are not worth it inside a chat request
const DEFAULT_RETRY_WAIT_MS = 2_000;

export class AllProvidersExhaustedError extends Error {
  constructor(readonly attempts: string[]) {
    super(`All LLM providers are out of quota or unavailable (${attempts.join(", ")}).`);
  }
}

// "openrouter:google/gemma-4-31b-it:free" → provider openrouter, model "google/gemma-4-31b-it:free".
export function parseChain(value: string | undefined): ChainEntry[] {
  const entries = (value ?? "")
    .split(",")
    .map((part) => part.trim())
    .filter(Boolean)
    .map((part) => {
      const colon = part.indexOf(":");
      const provider = part.slice(0, colon) as ProviderName;
      const modelId = part.slice(colon + 1);
      if (colon < 1 || !modelId || !PROVIDERS.includes(provider)) {
        throw new Error(`LLM_CHAIN entry "${part}" must be <google|groq|openrouter>:<model-id>.`);
      }
      return { provider, modelId, label: `${provider}:${modelId}` };
    });
  if (entries.length === 0) throw new Error("LLM_CHAIN is not set (see .env.example).");
  return entries;
}

export function createProviderModel(entry: ChainEntry): Model {
  switch (entry.provider) {
    case "google":
      return createGoogle({ apiKey: process.env.GOOGLE_GENERATIVE_AI_API_KEY })(entry.modelId) as unknown as Model;
    case "groq":
      return createGroq({ apiKey: process.env.GROQ_API_KEY })(entry.modelId);
    case "openrouter":
      return createOpenAICompatible({
        name: "openrouter",
        baseURL: "https://openrouter.ai/api/v1",
        apiKey: process.env.OPENROUTER_API_KEY,
      })(entry.modelId) as unknown as Model;
  }
}

// Quota / rate limit (429, RESOURCE_EXHAUSTED) → worth one retry, then the next provider.
export function isQuotaError(error: unknown): boolean {
  if (APICallError.isInstance(error) && error.statusCode === 429) return true;
  const message = error instanceof Error ? error.message : String(error);
  return /quota|rate.?limit|resource.?exhausted|too many requests/i.test(message);
}

// Provider down or overloaded (5xx), or the model id is retired/unknown there (404):
// no retry, go straight to the next provider.
export function isUnavailableError(error: unknown): boolean {
  if (!APICallError.isInstance(error)) return false;
  const status = error.statusCode ?? 0;
  return status >= 500 || status === 404;
}

// How long to wait before the single retry; null = don't retry (wait too long).
export function retryDelayMs(error: unknown, maxWaitMs = MAX_RETRY_WAIT_MS): number | null {
  const header = APICallError.isInstance(error) ? error.responseHeaders?.["retry-after"] : undefined;
  if (header === undefined) return DEFAULT_RETRY_WAIT_MS;
  const seconds = Number(header);
  const waitMs = Number.isFinite(seconds) ? seconds * 1000 : new Date(header).getTime() - Date.now();
  if (!Number.isFinite(waitMs) || waitMs > maxWaitMs) return null;
  return Math.max(0, waitMs);
}

type FallbackOptions = {
  // Called with the label of the provider that served each call (one per agent step) and
  // the ms until it responded (for a stream: until the stream started).
  onServed?: (label: string, ms: number) => void;
  // Called with each backoff after a provider's 429 (retry-after), so evals can report
  // "quota wait" apart from latency.
  onQuotaWait?: (label: string, ms: number) => void;
  createModel?: (entry: ChainEntry) => Model; // tests inject fakes
  // Providers that ran out of quota earlier in this request; shared by every model of the
  // request so later steps skip them instead of waiting on another failed retry.
  exhausted?: Set<string>;
  sleep?: (ms: number) => Promise<void>;
  // Longest retry-after worth waiting for. Chat keeps the 8 s default; the eval script raises
  // it (LLM_MAX_RETRY_WAIT_MS) so a per-minute token limit means "wait", not "exhausted".
  maxRetryWaitMs?: number;
};

export function createFallbackModel(chain: ChainEntry[], options: FallbackOptions = {}): Model {
  const create = options.createModel ?? createProviderModel;
  const sleep = options.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  const models = new Map<string, Model>();
  const modelFor = (entry: ChainEntry) => {
    if (!models.has(entry.label)) models.set(entry.label, create(entry));
    return models.get(entry.label)!;
  };

  const exhausted = options.exhausted ?? new Set<string>();

  async function withFallback<T>(call: (model: Model) => PromiseLike<T>): Promise<T> {
    const attempts: string[] = [];
    for (const entry of chain) {
      if (exhausted.has(entry.label)) continue;
      for (let attempt = 1; attempt <= 2; attempt++) {
        const started = Date.now();
        try {
          const result = await call(modelFor(entry));
          const ms = Date.now() - started;
          console.info(`[genie] LLM call served by ${entry.label} (${ms} ms to respond)`);
          options.onServed?.(entry.label, ms);
          return result;
        } catch (error) {
          attempts.push(`${entry.label}#${attempt}`);
          const reason = (error instanceof Error ? error.message : String(error)).slice(0, 120);
          console.warn(`[genie] ${entry.label} failed after ${Date.now() - started} ms: ${reason}`);
          if (isUnavailableError(error)) {
            console.warn(`[genie] ${entry.label} unavailable (${(error as APICallError).statusCode}); next provider`);
            exhausted.add(entry.label);
            break;
          }
          if (!isQuotaError(error)) throw error; // a real bug (bad request etc.): surface it
          const wait = attempt === 1 ? retryDelayMs(error, options.maxRetryWaitMs) : null;
          console.warn(`[genie] ${entry.label} quota error; ${wait === null ? "next provider" : `retry in ${wait} ms`}`);
          if (wait === null) {
            exhausted.add(entry.label); // "then move to the next provider for that request" (§2)
            break;
          }
          options.onQuotaWait?.(entry.label, wait);
          await sleep(wait);
        }
      }
    }
    throw new AllProvidersExhaustedError(attempts);
  }

  return {
    specificationVersion: "v4",
    provider: "fallback",
    modelId: chain.map((entry) => entry.label).join(","),
    supportedUrls: {},
    doGenerate: (params: CallOptions) => withFallback((model) => model.doGenerate(params)),
    doStream: (params: CallOptions) => withFallback((model) => model.doStream(params)),
  } as Model;
}

// The chain from env, as one model. Throws a clear error when LLM_CHAIN is missing.
export function getModel(
  onServed?: (label: string, ms: number) => void,
  exhausted?: Set<string>,
  onQuotaWait?: (label: string, ms: number) => void,
): Model {
  const maxRetryWaitMs = Number(process.env.LLM_MAX_RETRY_WAIT_MS) || undefined;
  return createFallbackModel(parseChain(process.env.LLM_CHAIN), { onServed, exhausted, maxRetryWaitMs, onQuotaWait });
}
