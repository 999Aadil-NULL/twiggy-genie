// M5: the free-tier provider fallback chain (MASTER_GUIDE §2 "LLM budget"), with fake models.
import { APICallError } from "ai";
import { describe, expect, it } from "vitest";
import {
  AllProvidersExhaustedError,
  createFallbackModel,
  holdUntilText,
  isMalformedToolCallError,
  parseChain,
  retryDelayMs,
  type ChainEntry,
  type Model,
} from "../lib/agent/model";

function apiError(statusCode: number, headers: Record<string, string> = {}) {
  return new APICallError({ message: `HTTP ${statusCode}`, url: "https://x", requestBodyValues: {}, statusCode, responseHeaders: headers });
}

// A fake provider whose doGenerate follows a script: an error to throw, or "ok".
function fakeModels(scripts: Record<string, (Error | "ok")[]>, calls: string[]) {
  return (entry: ChainEntry) =>
    ({
      doGenerate: async () => {
        calls.push(entry.label);
        const next = scripts[entry.provider].shift() ?? "ok";
        if (next !== "ok") throw next;
        return { served: entry.label };
      },
    }) as unknown as Model;
}

const chain = parseChain("google:g-model,groq:q-model,openrouter:vendor/model:free");
const noSleep = async () => {};

describe("parseChain", () => {
  it("splits provider from model id on the first colon only", () => {
    expect(chain.map((e) => e.label)).toEqual(["google:g-model", "groq:q-model", "openrouter:vendor/model:free"]);
    expect(chain[2].modelId).toBe("vendor/model:free");
  });

  it("rejects a missing chain or an unknown provider", () => {
    expect(() => parseChain(undefined)).toThrow(/LLM_CHAIN is not set/);
    expect(() => parseChain("openai:gpt")).toThrow(/must be/);
  });
});

describe("retryDelayMs", () => {
  it("honours a short retry-after and skips the retry when it is long", () => {
    expect(retryDelayMs(apiError(429, { "retry-after": "1" }))).toBe(1000);
    expect(retryDelayMs(apiError(429, { "retry-after": "60" }))).toBeNull();
    expect(retryDelayMs(apiError(429))).toBe(2000);
    // The eval raises the cap, so a per-minute limit's 60 s retry-after is waited out.
    expect(retryDelayMs(apiError(429, { "retry-after": "60" }), 60_000)).toBe(60_000);
  });
});

describe("createFallbackModel", () => {
  const call = (model: Model) => model.doGenerate({} as never) as Promise<unknown>;

  it("uses the first provider when it works, and reports it", async () => {
    const calls: string[] = [];
    const served: string[] = [];
    const model = createFallbackModel(chain, { createModel: fakeModels({ google: [], groq: [], openrouter: [] }, calls), onServed: (l) => served.push(l), sleep: noSleep });
    await call(model);
    expect(served).toEqual(["google:g-model"]);
  });

  it("retries a quota error once, then moves to the next provider", async () => {
    const calls: string[] = [];
    const served: string[] = [];
    const scripts = { google: [apiError(429), apiError(429)], groq: [], openrouter: [] };
    const model = createFallbackModel(chain, { createModel: fakeModels(scripts, calls), onServed: (l) => served.push(l), sleep: noSleep });
    await call(model);
    expect(calls).toEqual(["google:g-model", "google:g-model", "groq:q-model"]);
    expect(served).toEqual(["groq:q-model"]);
  });

  it("reports each 429 backoff as quota wait", async () => {
    const waits: [string, number][] = [];
    const scripts = { google: [apiError(429, { "retry-after": "1" })], groq: [], openrouter: [] };
    const model = createFallbackModel(chain, { createModel: fakeModels(scripts, []), onQuotaWait: (label, ms) => waits.push([label, ms]), sleep: noSleep });
    await call(model);
    expect(waits).toEqual([["google:g-model", 1000]]);
  });

  it("skips a provider that ran out of quota for the rest of the request", async () => {
    const calls: string[] = [];
    const scripts = { google: [apiError(429), apiError(429)], groq: [], openrouter: [] };
    const model = createFallbackModel(chain, { createModel: fakeModels(scripts, calls), exhausted: new Set(), sleep: noSleep });
    await call(model);
    await call(model); // second step of the same request: google is not tried again
    expect(calls).toEqual(["google:g-model", "google:g-model", "groq:q-model", "groq:q-model"]);
  });

  it("skips a retired model id (404) without retrying", async () => {
    const calls: string[] = [];
    const model = createFallbackModel(chain, { createModel: fakeModels({ google: [apiError(404)], groq: [], openrouter: [] }, calls), sleep: noSleep });
    await call(model);
    expect(calls).toEqual(["google:g-model", "groq:q-model"]);
  });

  it("skips a provider that is down (5xx) without retrying", async () => {
    const calls: string[] = [];
    const model = createFallbackModel(chain, { createModel: fakeModels({ google: [apiError(503)], groq: [], openrouter: [] }, calls), sleep: noSleep });
    await call(model);
    expect(calls).toEqual(["google:g-model", "groq:q-model"]);
  });

  it("surfaces a real error (e.g. 400) instead of hiding it behind another provider", async () => {
    const calls: string[] = [];
    const model = createFallbackModel(chain, { createModel: fakeModels({ google: [apiError(400)], groq: [], openrouter: [] }, calls), sleep: noSleep });
    await expect(call(model)).rejects.toThrow("HTTP 400");
    expect(calls).toEqual(["google:g-model"]);
  });

  it("throws AllProvidersExhaustedError when every provider is out of quota", async () => {
    const quota = () => [apiError(429), apiError(429)];
    const model = createFallbackModel(chain, {
      createModel: fakeModels({ google: quota(), groq: quota(), openrouter: quota() }, []),
      sleep: noSleep,
    });
    await expect(call(model)).rejects.toBeInstanceOf(AllProvidersExhaustedError);
  });
});

// Malformed tool calls (human decision, 25 Dec): retry the step once on the next provider.
const malformed = (message: string) => new Error(message);
const PARSE_FAIL = "Failed to parse tool call arguments as JSON";
const CHANNEL_LEAK = "tool call validation failed: attempted to call tool 'preview_order<|channel|>commentary' which was not in request.tools";

// A fake provider whose doStream sends the given chunks (an error chunk mid-stream, like Groq).
function streamingModels(scripts: Record<string, { type: string; [k: string]: unknown }[][]>, calls: string[]) {
  return (entry: ChainEntry) =>
    ({
      doStream: async () => {
        calls.push(entry.label);
        const chunks = scripts[entry.provider].shift() ?? [{ type: "text-delta", delta: `from ${entry.label}` }, { type: "finish" }];
        return { stream: new ReadableStream({ start: (c) => { for (const chunk of chunks) c.enqueue(chunk); c.close(); } }) };
      },
    }) as unknown as Model;
}
async function readAll(stream: ReadableStream<any>) {
  const out: any[] = [];
  const reader = stream.getReader();
  for (;;) { const { done, value } = await reader.read(); if (done) return out; out.push(value); }
}

describe("malformed tool calls", () => {
  it("recognises the provider errors seen in the eval", () => {
    expect(isMalformedToolCallError(malformed(PARSE_FAIL))).toBe(true);
    expect(isMalformedToolCallError(malformed(CHANNEL_LEAK))).toBe(true);
    // Eval S23: Groq's stream error chunk is a plain object, not an Error.
    expect(isMalformedToolCallError({ message: `Tool call validation failed: ${CHANNEL_LEAK}`, type: "invalid_request_error" })).toBe(true);
    expect(isMalformedToolCallError({ error: { message: CHANNEL_LEAK } })).toBe(true);
    expect(isMalformedToolCallError({ message: "Rate limit reached" })).toBe(false);
    expect(isMalformedToolCallError(apiError(400))).toBe(false);
    expect(isMalformedToolCallError(apiError(429))).toBe(false);
  });

  it("a thrown malformed call is retried once on the next provider; both attempts are reported", async () => {
    const calls: string[] = [];
    const rejected: string[] = [];
    const served: string[] = [];
    const model = createFallbackModel(chain, {
      createModel: fakeModels({ google: [malformed(PARSE_FAIL)], groq: [], openrouter: [] }, calls),
      sleep: noSleep,
      onRejected: (label) => rejected.push(label),
      onServed: (label) => served.push(label),
    });
    expect(await model.doGenerate({} as never)).toEqual({ served: "groq:q-model" });
    expect(calls).toEqual(["google:g-model", "groq:q-model"]);
    expect(rejected).toEqual(["google:g-model"]);
    expect(served).toEqual(["groq:q-model"]);
  });

  it("an error chunk in the stream before any text is retried on the next provider", async () => {
    const calls: string[] = [];
    const rejected: string[] = [];
    const model = createFallbackModel(chain, {
      createModel: streamingModels({ google: [[{ type: "stream-start" }, { type: "error", error: malformed(CHANNEL_LEAK) }]], groq: [], openrouter: [] }, calls),
      sleep: noSleep,
      onRejected: (label) => rejected.push(label),
    });
    const { stream } = await model.doStream({} as never);
    const chunks = await readAll(stream);
    expect(chunks.map((c) => c.type)).toEqual(["text-delta", "finish"]);
    expect(chunks[0].delta).toBe("from groq:q-model");
    expect(calls).toEqual(["google:g-model", "groq:q-model"]);
    expect(rejected).toEqual(["google:g-model"]);
  });

  it("a plain-object error chunk (Groq's shape) before any text is retried too", async () => {
    const calls: string[] = [];
    const rejected: string[] = [];
    const model = createFallbackModel(chain, {
      createModel: streamingModels({ google: [[{ type: "stream-start" }, { type: "error", error: { message: `Tool call validation failed: ${CHANNEL_LEAK}`, type: "invalid_request_error" } }]], groq: [], openrouter: [] }, calls),
      sleep: noSleep,
      onRejected: (label) => rejected.push(label),
    });
    const { stream } = await model.doStream({} as never);
    const chunks = await readAll(stream);
    expect(chunks.map((c) => c.type)).toEqual(["text-delta", "finish"]);
    expect(chunks[0].delta).toBe("from groq:q-model");
    expect(calls).toEqual(["google:g-model", "groq:q-model"]);
    expect(rejected).toEqual(["google:g-model"]);
  });

  it("only once per step: a second malformed call surfaces the error", async () => {
    const calls: string[] = [];
    const model = createFallbackModel(chain, {
      createModel: fakeModels({ google: [malformed(PARSE_FAIL)], groq: [malformed(PARSE_FAIL)], openrouter: [] }, calls),
      sleep: noSleep,
    });
    await expect(model.doGenerate({} as never)).rejects.toThrow(PARSE_FAIL);
    expect(calls).toEqual(["google:g-model", "groq:q-model"]);
  });

  it("the provider is not marked exhausted: the next step starts with it again", async () => {
    const calls: string[] = [];
    const exhausted = new Set<string>();
    const models = fakeModels({ google: [malformed(PARSE_FAIL)], groq: [], openrouter: [] }, calls);
    await createFallbackModel(chain, { createModel: models, sleep: noSleep, exhausted }).doGenerate({} as never);
    await createFallbackModel(chain, { createModel: models, sleep: noSleep, exhausted }).doGenerate({} as never);
    expect(calls).toEqual(["google:g-model", "groq:q-model", "google:g-model"]);
    expect(exhausted.size).toBe(0);
  });

  it("holdUntilText replays held chunks and passes later ones through; errors after text are not retried", async () => {
    const source = new ReadableStream({ start: (c) => { c.enqueue({ type: "reasoning" }); c.enqueue({ type: "text-delta" }); c.enqueue({ type: "error", error: malformed(PARSE_FAIL) }); c.close(); } });
    const chunks = await readAll(await holdUntilText(source as ReadableStream<{ type: string }>));
    expect(chunks.map((c) => c.type)).toEqual(["reasoning", "text-delta", "error"]);
  });
});
