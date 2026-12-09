// eslint-disable-next-line import-x/no-unresolved -- "bun:test" is a virtual Bun built-in with no resolvable file path
import { describe, expect, test } from "bun:test";

import { CircuitOpenError } from "../../../lib/circuit-breaker";

import { JSON_MODE_ENVELOPE } from "./openai-compatible";
import {
  AnthropicProvider,
  AI_LLM_API_VERSION,
  AI_LLM_DEFAULT_BASE_URL,
  AI_LLM_MAX_ATTEMPTS,
  createAnthropicProvider,
  isTransientLlmFailure,
  LlmProviderError,
} from "./provider";

import type { LlmGenerateInput } from "./provider";
import type { CircuitBreaker } from "../../../lib/circuit-breaker";

const API_KEY = "sk-ant-test-1234567890";
const MODEL = "claude-3-5-haiku-20241022";

function jsonResponse(data: unknown, init: { status: number; headers?: Record<string, string> }) {
  return new Response(JSON.stringify(data), {
    status: init.status,
    headers: { "content-type": "application/json", ...init.headers },
  });
}

function okGeneration() {
  return jsonResponse(
    {
      id: "msg_1",
      model: MODEL,
      stop_reason: "end_turn",
      content: [{ type: "text", text: "The answer is 42." }],
      usage: { input_tokens: 10, output_tokens: 5 },
    },
    { status: 200 },
  );
}

function stubFetch(getResponse: () => Response | Promise<Response>) {
  const calls: { url: string; init: RequestInit }[] = [];
  const fn = (async (url: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(url), init: init ?? {} });
    return getResponse();
  }) as unknown as typeof globalThis.fetch;
  return { fetch: fn, calls };
}

function providerWith(fetch: typeof globalThis.fetch, overrides: Record<string, unknown> = {}) {
  return createAnthropicProvider({
    apiKey: API_KEY,
    fetch,
    sleep: async () => undefined,
    ...overrides,
  });
}

const GENERATE_INPUT: LlmGenerateInput = {
  model: MODEL,
  prompt: "What is the meaning of life?",
};

describe("AnthropicProvider.generate request shape", () => {
  test("posts to /messages with the Anthropic headers and a streamless body", async () => {
    const { fetch, calls } = stubFetch(okGeneration);
    const provider = providerWith(fetch);

    await provider.generate({
      ...GENERATE_INPUT,
      system: "Be concise.",
      maxTokens: 64,
      userId: "user-1",
    });

    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe(`${AI_LLM_DEFAULT_BASE_URL}/messages`);
    expect(calls[0].init.method).toBe("POST");
    expect(calls[0].init.headers).toMatchObject({
      "x-api-key": API_KEY,
      "anthropic-version": AI_LLM_API_VERSION,
      "content-type": "application/json",
    });

    const body = JSON.parse(String(calls[0].init.body));
    expect(body).toMatchObject({
      model: MODEL,
      max_tokens: 64,
      stream: false,
      system: "Be concise.",
      messages: [{ role: "user", content: "What is the meaning of life?" }],
      metadata: { user_id: "user-1" },
    });
  });

  test("sends metadata.user_id by default and omits it under zero retention", async () => {
    const defaultCalls = stubFetch(okGeneration);
    await providerWith(defaultCalls.fetch).generate({ ...GENERATE_INPUT, userId: "user-1" });
    expect(JSON.parse(String(defaultCalls.calls[0].init.body)).metadata.user_id).toBe("user-1");

    const zeroRetentionCalls = stubFetch(okGeneration);
    await providerWith(zeroRetentionCalls.fetch, { zeroRetention: true }).generate({
      ...GENERATE_INPUT,
      userId: "user-1",
    });
    expect(JSON.parse(String(zeroRetentionCalls.calls[0].init.body)).metadata).toBeUndefined();
  });

  test("strips a trailing slash from a custom base URL", async () => {
    const { fetch, calls } = stubFetch(okGeneration);
    await providerWith(fetch, { baseUrl: "https://proxy.example.com/v1/" }).generate(
      GENERATE_INPUT,
    );
    expect(calls[0].url).toBe("https://proxy.example.com/v1/messages");
  });
});

describe("AnthropicProvider.generate success path", () => {
  test("returns assembled text, the serving model, usage, and stop reason", async () => {
    const { fetch } = stubFetch(okGeneration);
    const provider = providerWith(fetch);

    const generation = await provider.generate(GENERATE_INPUT);

    expect(generation.content).toBe("The answer is 42.");
    expect(generation.model).toBe(MODEL);
    expect(generation.usage).toEqual({ inputTokens: 10, outputTokens: 5, totalTokens: 15 });
    expect(generation.stopReason).toBe("end_turn");
  });

  test("counts cached tokens in input usage", async () => {
    const { fetch } = stubFetch(() =>
      jsonResponse(
        {
          model: MODEL,
          content: [{ type: "text", text: "ok" }],
          usage: {
            input_tokens: 10,
            cache_creation_input_tokens: 6,
            cache_read_input_tokens: 4,
            output_tokens: 5,
          },
        },
        { status: 200 },
      ),
    );
    const generation = await providerWith(fetch).generate(GENERATE_INPUT);
    expect(generation.usage).toEqual({ inputTokens: 20, outputTokens: 5, totalTokens: 25 });
  });
});

describe("AnthropicProvider.generate failure taxonomy", () => {
  test("retries a transient 5xx up to the attempt budget, then surfaces the last error", async () => {
    let calls = 0;
    const { fetch } = stubFetch(() => {
      calls += 1;
      return calls < AI_LLM_MAX_ATTEMPTS
        ? jsonResponse({ error: { type: "overloaded_error", message: "busy" } }, { status: 529 })
        : okGeneration();
    });
    const generation = await providerWith(fetch).generate(GENERATE_INPUT);

    expect(calls).toBe(AI_LLM_MAX_ATTEMPTS);
    expect(generation.content).toBe("The answer is 42.");
  });

  test("never retries a 4xx", async () => {
    let calls = 0;
    const { fetch } = stubFetch(() => {
      calls += 1;
      return jsonResponse(
        { error: { type: "invalid_request_error", message: "bad model" } },
        { status: 400 },
      );
    });

    const error = await providerWith(fetch)
      .generate(GENERATE_INPUT)
      .catch((e) => e);

    expect(calls).toBe(1);
    expect(error).toBeInstanceOf(LlmProviderError);
    expect(error.kind).toBe("http");
    expect(error.status).toBe(400);
  });

  test("classifies an AbortError as a timeout", async () => {
    const { fetch } = stubFetch(() => {
      const err = new Error("aborted") as Error & { name: string };
      err.name = "AbortError";
      throw err;
    });

    const error = await providerWith(fetch)
      .generate(GENERATE_INPUT)
      .catch((e) => e);

    expect(error).toBeInstanceOf(LlmProviderError);
    expect(error.kind).toBe("timeout");
    expect(error.status).toBe(504);
  });

  test("a caller's aborted signal cancels the request and is never retried", async () => {
    let calls = 0;
    const controller = new AbortController();
    const fetch = (async (_url: string | URL | Request, init?: RequestInit) => {
      calls += 1;
      // The caller gives up while the request is in flight.
      controller.abort();
      if (init?.signal?.aborted) {
        const err = new Error("aborted") as Error & { name: string };
        err.name = "AbortError";
        throw err;
      }
      return okGeneration();
    }) as unknown as typeof globalThis.fetch;

    const error = await providerWith(fetch)
      .generate({ ...GENERATE_INPUT, signal: controller.signal })
      .catch((e) => e);

    expect(calls).toBe(1);
    expect(error).toBeInstanceOf(LlmProviderError);
    expect(error.kind).toBe("timeout");
  });

  test("a signal already aborted before the call never reaches a live request", async () => {
    const controller = new AbortController();
    controller.abort();
    const seen: (AbortSignal | null | undefined)[] = [];
    const fetch = (async (_url: string | URL | Request, init?: RequestInit) => {
      seen.push(init?.signal);
      const err = new Error("aborted") as Error & { name: string };
      err.name = "AbortError";
      throw err;
    }) as unknown as typeof globalThis.fetch;

    const error = await providerWith(fetch)
      .generate({ ...GENERATE_INPUT, signal: controller.signal })
      .catch((e) => e);

    expect(seen).toHaveLength(1);
    expect(seen[0]?.aborted).toBe(true);
    expect(error.kind).toBe("timeout");
  });

  test("classifies a thrown fetch error as a network failure", async () => {
    const { fetch } = stubFetch(() => {
      throw new TypeError("fetch failed");
    });

    const error = await providerWith(fetch)
      .generate(GENERATE_INPUT)
      .catch((e) => e);

    expect(error).toBeInstanceOf(LlmProviderError);
    expect(error.kind).toBe("network");
    expect(error.status).toBe(503);
  });

  test("scrubs the API key from a provider-echoed error payload", async () => {
    const { fetch } = stubFetch(() =>
      jsonResponse(
        {
          error: {
            type: "authentication_error",
            message: `invalid x-api-key: ${API_KEY} is not valid`,
          },
        },
        { status: 401 },
      ),
    );

    const error = await providerWith(fetch)
      .generate(GENERATE_INPUT)
      .catch((e) => e);

    expect(error.message).not.toContain(API_KEY);
    expect(JSON.stringify(error.data)).not.toContain(API_KEY);
  });

  test("an open circuit surfaces as 503 circuit_open without calling the provider", async () => {
    let called = false;
    const { fetch, calls } = stubFetch(() => {
      called = true;
      return okGeneration();
    });
    const openBreaker: CircuitBreaker = {
      async execute() {
        throw new CircuitOpenError("school");
      },
      async state() {
        return "open";
      },
    };

    const error = await providerWith(fetch, { circuitBreaker: openBreaker })
      .generate({ ...GENERATE_INPUT, circuitKey: "school" })
      .catch((e) => e);

    expect(called).toBe(false);
    expect(calls).toHaveLength(0);
    expect(error).toBeInstanceOf(LlmProviderError);
    expect(error.kind).toBe("circuit_open");
    expect(error.status).toBe(503);
  });
});

describe("isTransientLlmFailure", () => {
  test("true for timeouts, network failures, 5xx, and 429", () => {
    expect(isTransientLlmFailure(new LlmProviderError("t", 504, "timeout"))).toBe(true);
    expect(isTransientLlmFailure(new LlmProviderError("n", 503, "network"))).toBe(true);
    expect(isTransientLlmFailure(new LlmProviderError("5", 500, "http"))).toBe(true);
    expect(isTransientLlmFailure(new LlmProviderError("r", 429, "http"))).toBe(true);
  });

  test("false for a 4xx verdict and for an open circuit", () => {
    expect(isTransientLlmFailure(new LlmProviderError("r", 400, "http"))).toBe(false);
    expect(isTransientLlmFailure(new CircuitOpenError("school"))).toBe(false);
    expect(isTransientLlmFailure(new Error("boom"))).toBe(false);
  });
});

describe("AnthropicProvider.stream", () => {
  function sseStream(events: string[]): Response {
    const encoder = new TextEncoder();
    const body = new ReadableStream({
      start(controller) {
        for (const event of events) {
          controller.enqueue(encoder.encode(event));
        }
        controller.close();
      },
    });
    return new Response(body, {
      status: 200,
      headers: { "content-type": "text/event-stream" },
    });
  }

  test("yields text deltas and a final done event with accumulated usage", async () => {
    const { fetch } = stubFetch(() =>
      sseStream([
        `event: message_start\ndata: {"type":"message_start","message":{"model":"${MODEL}","usage":{"input_tokens":10}}}\n\n`,
        `event: content_block_delta\ndata: {"type":"content_block_delta","delta":{"type":"text_delta","text":"Hello"}}\n\n`,
        `event: content_block_delta\ndata: {"type":"content_block_delta","delta":{"type":"text_delta","text":" world"}}\n\n`,
        `event: message_delta\ndata: {"type":"message_delta","usage":{"output_tokens":5},"delta":{"stop_reason":"end_turn"}}\n\n`,
        `event: message_stop\ndata: {"type":"message_stop"}\n\n`,
      ]),
    );
    const provider = providerWith(fetch);

    const events = [];
    for await (const event of provider.stream(GENERATE_INPUT)) {
      events.push(event);
    }

    expect(events).toEqual([
      { type: "delta", delta: "Hello", text: "Hello" },
      { type: "delta", delta: " world", text: "Hello world" },
      {
        type: "done",
        text: "Hello world",
        usage: { inputTokens: 10, outputTokens: 5, totalTokens: 15 },
        stopReason: "end_turn",
        model: MODEL,
      },
    ]);
  });

  test("a truncated stream still yields done with what it received", async () => {
    const { fetch } = stubFetch(() =>
      sseStream([
        `data: {"type":"message_start","message":{"model":"${MODEL}","usage":{"input_tokens":10}}}\n\n`,
        `data: {"type":"content_block_delta","delta":{"type":"text_delta","text":"partial"}}\n\n`,
      ]),
    );

    const events = [];
    for await (const event of providerWith(fetch).stream(GENERATE_INPUT)) {
      events.push(event);
    }

    expect(events.at(-1)).toMatchObject({
      type: "done",
      text: "partial",
      usage: { inputTokens: 10, outputTokens: 0, totalTokens: 10 },
    });
  });

  test("an error event mid-stream throws", async () => {
    const { fetch } = stubFetch(() =>
      sseStream([
        `data: {"type":"error","error":{"type":"overloaded_error","message":"busy"}}\n\n`,
      ]),
    );

    const provider = providerWith(fetch);
    const error = await (async () => {
      for await (const _event of provider.stream(GENERATE_INPUT)) {
        // no-op
      }
    })().catch((e) => e);

    expect(error).toBeInstanceOf(LlmProviderError);
    expect(error.status).toBe(500);
  });
});

describe("AnthropicProvider timeouts until the body is read", () => {
  /** A stream that sends `first` and then nothing, ever; records whether it was cancelled. */
  function stallingBody(first: string) {
    const state = { cancelled: false };
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        if (first) controller.enqueue(new TextEncoder().encode(first));
      },
      cancel() {
        state.cancelled = true;
      },
    });
    return { body, state };
  }

  async function drain(provider: ReturnType<typeof providerWith>) {
    const events: unknown[] = [];
    const error = await (async () => {
      for await (const event of provider.stream(GENERATE_INPUT)) events.push(event);
    })().catch((e: unknown) => e);
    return { events, error };
  }

  test("a stream that goes quiet is aborted by the idle timeout and its body cancelled", async () => {
    const { body, state } = stallingBody(
      `data: {"type":"content_block_delta","delta":{"type":"text_delta","text":"Hel"}}\n\n`,
    );
    const { fetch } = stubFetch(
      () => new Response(body, { status: 200, headers: { "content-type": "text/event-stream" } }),
    );

    const { events, error } = await drain(
      providerWith(fetch, { streamIdleTimeoutMs: 20, streamTotalTimeoutMs: 5_000 }),
    );

    expect(events).toEqual([{ type: "delta", delta: "Hel", text: "Hel" }]);
    expect(error).toBeInstanceOf(LlmProviderError);
    expect((error as LlmProviderError).kind).toBe("timeout");
    expect((error as LlmProviderError).message).toContain("stalled");
    expect(state.cancelled).toBe(true);
  });

  test("a stream that keeps trickling is still cut at the total timeout", async () => {
    const encoder = new TextEncoder();
    let timer: ReturnType<typeof setInterval> | undefined;
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        timer = setInterval(() => {
          controller.enqueue(
            encoder.encode(
              `data: {"type":"content_block_delta","delta":{"type":"text_delta","text":"."}}\n\n`,
            ),
          );
        }, 5);
      },
      cancel() {
        clearInterval(timer);
      },
    });
    const { fetch } = stubFetch(
      () => new Response(body, { status: 200, headers: { "content-type": "text/event-stream" } }),
    );

    const { events, error } = await drain(
      providerWith(fetch, { streamIdleTimeoutMs: 1_000, streamTotalTimeoutMs: 60 }),
    );
    clearInterval(timer);

    expect(events.length).toBeGreaterThan(0);
    expect((error as LlmProviderError).kind).toBe("timeout");
    expect((error as LlmProviderError).message).toContain("did not finish");
  });

  test("an OpenAI-compatible stream is bounded the same way", async () => {
    const { body } = stallingBody(`data: {"choices":[{"delta":{"content":"Hi"}}]}\n`);
    const { fetch } = stubFetch(
      () => new Response(body, { status: 200, headers: { "content-type": "text/event-stream" } }),
    );

    const { error } = await drain(
      providerWith(fetch, {
        apiFormat: "openai-compatible",
        baseUrl: "https://api.together.xyz/v1",
        streamIdleTimeoutMs: 20,
      }),
    );

    expect((error as LlmProviderError).kind).toBe("timeout");
  });

  test("the caller's signal aborts the request, cancels the body, and ends with what arrived", async () => {
    const { body, state } = stallingBody(
      `data: {"type":"message_start","message":{"model":"m","usage":{"input_tokens":12}}}\n\n` +
        `data: {"type":"content_block_delta","delta":{"type":"text_delta","text":"Partial answer"}}\n\n`,
    );
    const { fetch, calls } = stubFetch(
      () => new Response(body, { status: 200, headers: { "content-type": "text/event-stream" } }),
    );
    const caller = new AbortController();

    const events: unknown[] = [];
    for await (const event of providerWith(fetch, { streamIdleTimeoutMs: 5_000 }).stream({
      ...GENERATE_INPUT,
      signal: caller.signal,
    })) {
      events.push(event);
      if (events.length === 1) caller.abort();
    }

    // The upstream request was aborted and its body cancelled: the provider stops generating.
    expect(calls[0]!.init.signal?.aborted).toBe(true);
    expect(state.cancelled).toBe(true);
    expect(events).toHaveLength(2);
    expect(events[1]).toMatchObject({
      type: "done",
      text: "Partial answer",
      stopReason: "cancelled",
      // input from message_start; output never reported, so estimated from the text (14 chars).
      usage: { inputTokens: 12, outputTokens: 4, totalTokens: 16 },
    });
  });

  test("a signal already aborted sends no request and yields nothing", async () => {
    const { fetch, calls } = stubFetch(() => new Response("", { status: 200 }));
    const caller = new AbortController();
    caller.abort();

    const events: unknown[] = [];
    for await (const event of providerWith(fetch).stream({
      ...GENERATE_INPUT,
      signal: caller.signal,
    })) {
      events.push(event);
    }

    expect(calls).toHaveLength(0);
    expect(events).toEqual([]);
  });

  test("an OpenAI-compatible stream ends the same way when the caller cancels", async () => {
    const { body, state } = stallingBody(`data: {"choices":[{"delta":{"content":"Hi"}}]}\n`);
    const { fetch } = stubFetch(
      () => new Response(body, { status: 200, headers: { "content-type": "text/event-stream" } }),
    );
    const caller = new AbortController();

    const events: unknown[] = [];
    for await (const event of providerWith(fetch, {
      apiFormat: "openai-compatible",
      baseUrl: "https://api.together.xyz/v1",
      streamIdleTimeoutMs: 5_000,
    }).stream({ ...GENERATE_INPUT, signal: caller.signal })) {
      events.push(event);
      if (events.length === 1) caller.abort();
    }

    expect(state.cancelled).toBe(true);
    expect(events[1]).toMatchObject({ type: "done", text: "Hi", stopReason: "cancelled" });
  });

  test("a consumer that stops early cancels the body", async () => {
    const { body, state } = stallingBody(
      `data: {"type":"content_block_delta","delta":{"type":"text_delta","text":"Hi"}}\n\n`,
    );
    const { fetch } = stubFetch(
      () => new Response(body, { status: 200, headers: { "content-type": "text/event-stream" } }),
    );

    for await (const _event of providerWith(fetch).stream(GENERATE_INPUT)) break;

    expect(state.cancelled).toBe(true);
  });

  test("generate() times out on a body that never finishes, not only on the headers", async () => {
    // A fresh stalling body per attempt: a timeout is transient, so generate() retries it.
    const { fetch, calls } = stubFetch(
      () =>
        new Response(stallingBody('{"id":"msg_1",').body, {
          status: 200,
          headers: { "content-type": "application/json" },
        }),
    );

    const error = await providerWith(fetch, { timeoutMs: 30 })
      .generate(GENERATE_INPUT)
      .catch((e: unknown) => e);

    expect(error).toBeInstanceOf(LlmProviderError);
    expect((error as LlmProviderError).kind).toBe("timeout");
    expect(calls).toHaveLength(AI_LLM_MAX_ATTEMPTS);
  });
});

describe("apiFormat: openai-compatible", () => {
  const BASE_URL = "https://api.together.xyz/v1";
  const QWEN = "Qwen/Qwen3.5-9B";
  const openAi = (fetch: typeof globalThis.fetch) =>
    providerWith(fetch, { apiFormat: "openai-compatible", baseUrl: `${BASE_URL}/` });

  function okChat(content: string) {
    return jsonResponse(
      {
        id: "chat_1",
        object: "chat.completion",
        model: QWEN,
        choices: [{ index: 0, message: { role: "assistant", content }, finish_reason: "stop" }],
        usage: { prompt_tokens: 12, completion_tokens: 4, total_tokens: 16 },
      },
      { status: 200 },
    );
  }

  function sse(lines: string[]): Response {
    const encoder = new TextEncoder();
    const body = new ReadableStream({
      start(controller) {
        for (const line of lines) controller.enqueue(encoder.encode(line));
        controller.close();
      },
    });
    return new Response(body, { status: 200, headers: { "content-type": "text/event-stream" } });
  }

  test("requires a baseUrl", () => {
    const { fetch } = stubFetch(() => okChat("x"));
    expect(() => providerWith(fetch, { apiFormat: "openai-compatible" })).toThrow(/baseUrl/);
  });

  test("posts a chat completion with a bearer token, the system message first, and reasoning off", async () => {
    const { fetch, calls } = stubFetch(() => okChat("42"));

    await openAi(fetch).generate({
      model: QWEN,
      prompt: "Question?",
      system: "Be brief.",
      maxTokens: 300,
      userId: "user-1",
    });

    expect(calls[0]!.url).toBe(`${BASE_URL}/chat/completions`);
    const headers = calls[0]!.init.headers as Record<string, string>;
    expect(headers.authorization).toBe(`Bearer ${API_KEY}`);
    expect(headers["x-api-key"]).toBeUndefined();
    expect(JSON.parse(calls[0]!.init.body as string)).toEqual({
      model: QWEN,
      max_tokens: 300,
      messages: [
        { role: "system", content: "Be brief." },
        { role: "user", content: "Question?" },
      ],
      stream: false,
      reasoning: { enabled: false },
    });
  });

  test("json: true turns on the host's JSON mode; the Anthropic format never sends it", async () => {
    const { fetch, calls } = stubFetch(() => okChat("{}"));
    await openAi(fetch).generate({ model: QWEN, prompt: "q", json: true });
    await openAi(fetch).generate({ model: QWEN, prompt: "q" });
    expect(JSON.parse(calls[0]!.init.body as string).response_format).toEqual({
      type: "json_object",
    });
    expect(JSON.parse(calls[1]!.init.body as string)).not.toHaveProperty("response_format");
    // JSON mode allows only an object, so the array the prompt asks for is requested in an envelope.
    expect(JSON.parse(calls[0]!.init.body as string).messages.at(-1).content).toBe(
      `q${JSON_MODE_ENVELOPE}`,
    );
    expect(JSON.parse(calls[1]!.init.body as string).messages.at(-1).content).toBe("q");

    const anthropic = stubFetch(okGeneration);
    await providerWith(anthropic.fetch).generate({ ...GENERATE_INPUT, json: true });
    expect(JSON.parse(anthropic.calls[0]!.init.body as string)).not.toHaveProperty(
      "response_format",
    );
  });

  test("reads the answer, usage, and finish reason, dropping an inline <think> block", async () => {
    const { fetch } = stubFetch(() =>
      okChat("<think>\nworking it out\n</think>\n\nThe answer is 42."),
    );

    const result = await openAi(fetch).generate({ model: QWEN, prompt: "q" });

    expect(result).toEqual({
      content: "The answer is 42.",
      model: QWEN,
      usage: { inputTokens: 12, outputTokens: 4, totalTokens: 16 },
      stopReason: "stop",
    });
  });

  test("keeps the error taxonomy: a 429 is retried, a 401 is not, and the key is scrubbed", async () => {
    let calls = 0;
    const { fetch } = stubFetch(() => {
      calls += 1;
      return jsonResponse(
        { error: { message: `bad key ${API_KEY}`, type: "invalid_request_error" } },
        { status: 401 },
      );
    });

    const error = await openAi(fetch)
      .generate({ model: QWEN, prompt: "q" })
      .catch((e) => e);

    expect(error).toBeInstanceOf(LlmProviderError);
    expect(error.status).toBe(401);
    expect(error.message).not.toContain(API_KEY);
    expect(calls).toBe(1);

    let attempts = 0;
    const { fetch: busy } = stubFetch(() => {
      attempts += 1;
      return attempts < 2
        ? jsonResponse({ error: { message: "rate limited" } }, { status: 429 })
        : okChat("ok");
    });
    expect((await openAi(busy).generate({ model: QWEN, prompt: "q" })).content).toBe("ok");
    expect(attempts).toBe(2);
  });

  test("streams content deltas and reports usage from the final chunk", async () => {
    const { fetch, calls } = stubFetch(() =>
      sse([
        `data: {"model":"${QWEN}","choices":[{"delta":{"role":"assistant","content":"Hel"}}]}\n\n`,
        `data: {"model":"${QWEN}","choices":[{"delta":{"content":"lo"},"finish_reason":"stop"}]}\n\n`,
        `data: {"model":"${QWEN}","choices":[],"usage":{"prompt_tokens":7,"completion_tokens":2}}\n\n`,
        "data: [DONE]\n\n",
      ]),
    );

    const events = [];
    for await (const event of openAi(fetch).stream({ model: QWEN, prompt: "hi" })) {
      events.push(event);
    }

    expect(JSON.parse(calls[0]!.init.body as string)).toMatchObject({
      stream: true,
      stream_options: { include_usage: true },
    });
    expect(events).toEqual([
      { type: "delta", delta: "Hel", text: "Hel" },
      { type: "delta", delta: "lo", text: "Hello" },
      {
        type: "done",
        text: "Hello",
        usage: { inputTokens: 7, outputTokens: 2, totalTokens: 9 },
        stopReason: "stop",
        model: QWEN,
      },
    ]);
  });

  test("estimates usage when the stream never reports it, so the answer is still metered", async () => {
    const { fetch } = stubFetch(() =>
      sse([`data: {"choices":[{"delta":{"content":"12345678"}}]}\n\n`, "data: [DONE]\n\n"]),
    );

    const events = [];
    for await (const event of openAi(fetch).stream({ model: QWEN, prompt: "abcd" })) {
      events.push(event);
    }

    expect(events.at(-1)).toMatchObject({
      type: "done",
      usage: { inputTokens: 1, outputTokens: 2, totalTokens: 3 },
      model: QWEN,
    });
  });

  test("an error chunk mid-stream throws", async () => {
    const { fetch } = stubFetch(() => sse([`data: {"error":{"message":"overloaded"}}\n\n`]));

    const error = await (async () => {
      for await (const _event of openAi(fetch).stream({ model: QWEN, prompt: "q" })) {
        // no-op
      }
    })().catch((e) => e);

    expect(error).toBeInstanceOf(LlmProviderError);
    expect(error.message).toBe("overloaded");
  });
});

describe("AnthropicProvider module surface", () => {
  test("createAnthropicProvider returns an AnthropicProvider", () => {
    const { fetch } = stubFetch(okGeneration);
    expect(providerWith(fetch)).toBeInstanceOf(AnthropicProvider);
  });
});
