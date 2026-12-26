// Free-tier LLM fallback chain (MASTER_GUIDE §2 "LLM budget").
// LLM_CHAIN = "google:<model>,groq:<model>,openrouter:<model>" (ids live only in env).
// Each model call (one agent step) tries providers in order: on a quota error it retries
// once (honouring retry-after), then moves to the next provider for that call. A malformed
// tool call (the provider rejects or can't parse the call the model made) is retried once,
// on the next provider, for that step only (human decision, 25 Dec).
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

// The model produced a tool call the provider rejected or couldn't parse (eval 25 Dec: Groq
// "Failed to parse tool call arguments as JSON", "tool call validation failed: … not in
// request.tools" for a tool named "preview_order<|channel|>commentary").
const MALFORMED_TOOL_CALL = /tool call validation failed|failed to parse tool call|tool_use_failed|not in request\.tools|invalid tool call/i;
export function isMalformedToolCallError(error: unknown): boolean {
  const body = APICallError.isInstance(error) ? (error.responseBody ?? "") : "";
  return MALFORMED_TOOL_CALL.test(`${errorText(error)} ${body}`);
}

// Eval S23 (policy v4): Groq's stream error chunk is the parsed JSON body ({ message, type }),
// not an Error, so String() gave "[object Object]" and the retry never ran.
function errorText(error: unknown): string {
  if (error instanceof Error) return error.message;
  if (typeof error === "object" && error !== null) {
    try {
      return JSON.stringify(error);
    } catch {
      return String(error);
    }
  }
  return String(error);
}

// Holds a stream's first chunks back until text starts (or the step ends), so an error the
// provider sends before that can still be retried elsewhere: nothing has reached the user yet.
// Tool calls only complete at the end of a step, so a tool-calling step is held whole.
// Throws that error; otherwise returns a stream that replays the held chunks, then the rest.
type StreamPart = { type: string; error?: unknown };
export async function holdUntilText<T extends StreamPart>(stream: ReadableStream<T>): Promise<ReadableStream<T>> {
  const reader = stream.getReader();
  const held: T[] = [];
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (value.type === "error" && isMalformedToolCallError(value.error)) {
      await reader.cancel().catch(() => undefined);
      throw value.error;
    }
    held.push(value);
    if (value.type === "text-delta") break;
  }
  return new ReadableStream<T>({
    start(controller) {
      for (const chunk of held) controller.enqueue(chunk);
    },
    async pull(controller) {
      const { done, value } = await reader.read();
      if (done) controller.close();
      else controller.enqueue(value);
    },
    cancel: (reason) => reader.cancel(reason),
  });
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
  // Called when a provider's tool call was malformed and the step moves to the next provider.
  onRejected?: (label: string, ms: number, reason: string) => void;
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
    let malformedRetried = false; // one malformed-tool-call retry per step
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
          if (isMalformedToolCallError(error)) {
            // Retry this step once on the next provider; this one stays usable for later steps.
            if (malformedRetried) throw error;
            malformedRetried = true;
            console.warn(`[genie] ${entry.label} made a malformed tool call; retrying the step on the next provider`);
            options.onRejected?.(entry.label, Date.now() - started, reason);
            break;
          }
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
    // A stream counts as served once its first text arrives (or the step ends) without a
    // malformed tool call, so such a call can still go to the next provider.
    doStream: (params: CallOptions) =>
      withFallback(async (model) => {
        const result = await model.doStream(params);
        return { ...result, stream: await holdUntilText(result.stream) };
      }),
  } as Model;
}

// The chain from env, as one model. Throws a clear error when LLM_CHAIN is missing.
export function getModel(
  onServed?: (label: string, ms: number) => void,
  exhausted?: Set<string>,
  onQuotaWait?: (label: string, ms: number) => void,
  onRejected?: (label: string, ms: number, reason: string) => void,
): Model {
  const maxRetryWaitMs = Number(process.env.LLM_MAX_RETRY_WAIT_MS) || undefined;
  return createFallbackModel(parseChain(process.env.LLM_CHAIN), { onServed, exhausted, maxRetryWaitMs, onQuotaWait, onRejected });
}
