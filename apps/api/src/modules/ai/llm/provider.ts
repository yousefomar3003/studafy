import { CircuitOpenError } from "../../../lib/circuit-breaker";
import { scrubSecret } from "../../../lib/scrub-secret";
import { redactPayload } from "../../../middleware/auditEmitter";

import {
  OPENAI_COMPATIBLE_PATH,
  openAiHeaders,
  openAiRequestBody,
  openAiResponseText,
  openAiStopReason,
  openAiUsage,
  routingPrivacy,
} from "./openai-compatible";

import type { OpenAiChatResponse, OpenAiStreamChunk } from "./openai-compatible";
import type { CircuitBreaker } from "../../../lib/circuit-breaker";
import type { Logger } from "../../../logger";

/**
 * Anthropic LLM provider (ST-164).
 *
 * The only place in the app that talks to the LLM plane. It speaks the Anthropic Messages API by
 * default, or an OpenAI-compatible chat-completions API (Together AI and the like) when
 * {@link AnthropicProviderOptions.apiFormat} is `"openai-compatible"` — only the wire format
 * differs (see ./openai-compatible.ts); everything below applies to both. It mirrors the ERPNext client's shape
 * deliberately — same failure taxonomy, same retry policy, same circuit-breaker boundary — so the
 * two outbound HTTP planes agree on what "a failure" means and when to back off.
 *
 * ## Failure taxonomy
 *
 * {@link LlmProviderError.kind} distinguishes the three things that can go wrong, because a retry
 * policy needs three different answers: a timeout (`kind: "timeout"`, synthesized status 504), a
 * network failure (`kind: "network"`, 503), and an HTTP verdict from the provider (`kind: "http"`,
 * the real status). {@link isTransientLlmFailure} is the shared predicate both this provider and
 * its circuit breaker use, so they cannot drift: timeouts, network failures, 5xx, and 429 are
 * transient; 4xx is a verdict from a healthy provider and is never retried.
 *
 * ## Retry policy
 *
 * Up to {@link AI_LLM_MAX_ATTEMPTS} total attempts with exponential backoff and full jitter, the
 * same policy the ERPNext client uses. The circuit breaker wraps the whole retry loop, keyed per
 * school, so one school's provider outage does not fail another's requests.
 *
 * ## Streaming
 *
 * `stream()` is the provider-level SSE surface — tested here, but not yet exposed over HTTP. The
 * future chat route will consume it; it is intentionally not a route today because the ST-155 gate
 * releases its quota hold when a handler returns, which races an SSE body that is still streaming
 * (see docs/rag/llm-gateway-and-model-routing.md). A stream fails fast: mid-stream errors surface
 * as a thrown {@link LlmProviderError} from the generator, and a truncated stream still yields a
 * final `done` event carrying what it received.
 *
 * ## Zero retention
 *
 * Zero-retention is a workspace-level agreement with the provider, not a per-request header (the
 * one header some clients send is undocumented and rejected with 400). The honest implementation:
 * when {@link AnthropicProviderOptions.zeroRetention} is true, the `metadata.user_id` field — the
 * one field the provider retains for abuse monitoring — is never sent. See
 * docs/runbooks/anthropic-provider-config.md.
 *
 * ## Secrets
 *
 * The API key is a header, never a URL parameter, so it cannot leak through a logged URL. Beyond
 * that, error payloads are run through the audit redactor and then scrubbed for any literal
 * occurrence of the key itself, because the provider echoes request context into some error bodies.
 * Nothing in this module logs `apiKey`.
 */

export const AI_LLM_MAX_ATTEMPTS = 3;
export const AI_LLM_DEFAULT_BASE_URL = "https://api.anthropic.com/v1";
export const AI_LLM_API_VERSION = "2023-06-01";
export const AI_LLM_DEFAULT_TIMEOUT_MS = 60_000;
/** A stream that sends nothing for this long is dead, not slow: abort it and free the socket. */
export const AI_LLM_STREAM_IDLE_TIMEOUT_MS = 30_000;
/**
 * The longest a stream may run end to end. The largest answer the gateway asks for (16,384 output
 * tokens, AI_LLM_MAX_RESERVE_TOKENS) streams in well under this at any normal provider speed.
 */
export const AI_LLM_STREAM_TOTAL_TIMEOUT_MS = 300_000;
export const AI_LLM_DEFAULT_MAX_TOKENS = 4096;
const LLM_BASE_BACKOFF_MS = 200;
const LLM_MAX_BACKOFF_MS = 2_000;

export type LlmFailureKind =
  /** The client's own AbortController fired. */
  | "timeout"
  /** DNS, connection refused, TLS, socket reset — the request never got an answer. */
  | "network"
  /** The provider answered with a non-2xx status. */
  | "http"
  /** The breaker refused to call at all. */
  | "circuit_open";

export interface LlmUsage {
  /** Input tokens (prompt + any cached prefix), as reported by the provider. */
  inputTokens: number;
  /** Output tokens, as reported by the provider. */
  outputTokens: number;
  /** input + output; the cost the route commits to quota. */
  totalTokens: number;
}

export interface LlmGenerateInput {
  /** The model id to call, already resolved through the routing table. */
  model: string;
  /** The user's prompt. */
  prompt: string;
  /** Optional system hint, sent as the request's `system` field. */
  system?: string;
  /** Output-token ceiling for this call; defaults to the provider's configured ceiling. */
  maxTokens?: number;
  /**
   * The caller parses the answer as JSON. An OpenAI-compatible host is then put in JSON mode, which
   * guarantees well-formed JSON but only allows an object at the top level (see
   * ./json-output.ts). The Anthropic Messages API has no such mode; the prompt alone carries it.
   */
  json?: boolean;
  /**
   * Sent as `metadata.user_id` unless the deployment is zero-retention. The provider retains this
   * field for abuse monitoring; omitting it is the zero-retention posture.
   */
  userId?: string;
  /** Breaker key — one circuit per school. Omitted when no breaker is wired in. */
  circuitKey?: string;
  /**
   * The caller's cancellation, honored by both entry points:
   *
   * - generate(): the caller's own deadline, on top of the provider's `timeoutMs`. Once it aborts,
   *   generate() cancels the request in flight and makes no further retry -- for a caller that has
   *   already given up and fallen back (exam grading at submit), a retry would only spend tokens
   *   nobody reads. Surfaces as a `timeout` LlmProviderError.
   * - stream(): the client closed the connection. Aborting it cancels the upstream request, so a
   *   stopped answer stops costing tokens, and ends the stream with a `done` event carrying what
   *   arrived (stop reason `"cancelled"`), like a truncated stream.
   */
  signal?: AbortSignal;
}

export interface LlmGeneration {
  /** The assembled text response. */
  content: string;
  /** The model that actually answered. */
  model: string;
  /** Tokens the provider reported for this generation; the cost the route commits to quota. */
  usage: LlmUsage;
  stopReason: string | null;
}

export type LlmStreamEvent =
  | { type: "delta"; delta: string; text: string }
  | { type: "done"; text: string; usage: LlmUsage; stopReason: string | null; model: string };

export interface LlmProvider {
  generate(input: LlmGenerateInput): Promise<LlmGeneration>;
  stream(input: LlmGenerateInput): AsyncGenerator<LlmStreamEvent, void, unknown>;
}

/** Which HTTP API the provider speaks (`AI_LLM_PROVIDER`). */
export type LlmApiFormat = "anthropic" | "openai-compatible";

export interface AnthropicProviderOptions {
  apiKey: string;
  /** Wire format. Default `"anthropic"`. `"openai-compatible"` requires {@link baseUrl}. */
  apiFormat?: LlmApiFormat;
  /**
   * API root the request path is appended to (`…/v1`). Defaults to the public Anthropic API; an
   * OpenAI-compatible provider has no default and must name its own (e.g. https://api.together.xyz/v1).
   */
  baseUrl?: string;
  /**
   * Whole-call timeout for generate(): connect + wait + reading the whole body. For stream() it
   * bounds the wait for the response headers; the body is bounded by the two stream timeouts.
   * Default 60s.
   */
  timeoutMs?: number;
  /** stream(): abort when no bytes arrive for this long. Default 30s. */
  streamIdleTimeoutMs?: number;
  /** stream(): abort when the whole stream runs longer than this. Default 5 min. */
  streamTotalTimeoutMs?: number;
  /** Server default for `max_tokens` when a request omits it. Default 4096. */
  defaultMaxTokens?: number;
  /** Zero-retention posture: never send `metadata.user_id` when true. Default false. */
  zeroRetention?: boolean;
  circuitBreaker?: CircuitBreaker;
  logger?: Logger;
  /** Injected in tests so retry backoff does not make the suite sleep for real. */
  sleep?: (ms: number) => Promise<void>;
  /** Injected in tests so the provider does not need a live network. */
  fetch?: typeof globalThis.fetch;
}

/** True when a failure is worth another attempt — and, separately, worth counting toward opening the circuit. */
export function isTransientLlmFailure(error: unknown): boolean {
  if (error instanceof CircuitOpenError) return false;
  if (!(error instanceof LlmProviderError)) return false;
  if (error.kind === "timeout" || error.kind === "network") return true;
  return error.status >= 500 || error.status === 429;
}

function backoffDelayMs(attempt: number): number {
  const ceiling = Math.min(LLM_MAX_BACKOFF_MS, LLM_BASE_BACKOFF_MS * 2 ** (attempt - 1));
  // Full jitter rather than a fixed exponential: several API tasks that failed against the same
  // outage would otherwise retry in lockstep and hit the recovering provider as a thundering herd.
  return Math.random() * ceiling;
}

const defaultSleep = (ms: number): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, ms));

/**
 * LLM-specific error.
 *
 * `status` is the HTTP status when the provider answered, and a synthesized one when it did not:
 * 504 for a timeout, 503 for a network failure or an open circuit. Read {@link kind} rather than
 * inferring the cause from the status.
 */
export class LlmProviderError extends Error {
  public readonly kind: LlmFailureKind;
  public readonly status: number;
  public readonly data: unknown;

  constructor(
    message: string,
    status: number,
    kind: LlmFailureKind,
    data?: unknown,
    secret?: string,
  ) {
    // The message can carry provider-echoed request context, so it is scrubbed on the same terms
    // as the payload.
    super(secret ? (scrubSecret(message, secret) as string) : message);
    this.name = "LlmProviderError";
    this.status = status;
    this.kind = kind;
    this.data = data;
  }
}

interface AnthropicUsage {
  input_tokens: number;
  output_tokens: number;
  cache_creation_input_tokens?: number;
  cache_read_input_tokens?: number;
}

interface AnthropicMessageResponse {
  model: string;
  content?: { type: string; text?: string }[];
  stop_reason?: string | null;
  usage?: Partial<AnthropicUsage>;
}

interface AnthropicStreamEvent {
  type: string;
  message?: { model?: string; usage?: Partial<AnthropicUsage> };
  delta?: { type?: string; text?: string; stop_reason?: string | null };
  usage?: Partial<AnthropicUsage>;
  error?: { type?: string; message?: string };
}

function usageFrom(usage: Partial<AnthropicUsage> | undefined): LlmUsage {
  const inputTokens =
    (usage?.input_tokens ?? 0) +
    (usage?.cache_creation_input_tokens ?? 0) +
    (usage?.cache_read_input_tokens ?? 0);
  const outputTokens = usage?.output_tokens ?? 0;
  return { inputTokens, outputTokens, totalTokens: inputTokens + outputTokens };
}

function extractText(response: AnthropicMessageResponse): string {
  return (response.content ?? [])
    .filter((block) => block.type === "text")
    .map((block) => block.text ?? "")
    .join("");
}

function extractErrorMessage(data: unknown): string {
  if (data && typeof data === "object") {
    const obj = data as { error?: unknown; message?: unknown };
    if (obj.error && typeof obj.error === "object") {
      const err = obj.error as { message?: unknown };
      if (typeof err.message === "string") return err.message;
    }
    if (typeof obj.message === "string") return obj.message;
  }
  return "AI provider error";
}

/** What the SSE readers need of a body reader (Bun's and the DOM's reader types differ). */
interface Chunk {
  done: boolean;
  value?: Uint8Array;
}
interface ChunkReader {
  read(): Promise<Chunk>;
  cancel(): Promise<void>;
  releaseLock(): void;
}

/** The deadlines of one stream: whichever fires first names the timeout. */
interface StreamDeadline {
  controller: AbortController;
  reason: "connect" | "idle" | "total" | "cancelled" | null;
}

/** The codebase's four-characters-per-token estimate, for usage a provider never reported. */
function estimateTokens(chars: number): number {
  return Math.ceil(chars / 4);
}

/** `promise`, or a rejection as soon as `signal` aborts -- whichever comes first. */
function untilAborted<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
  if (signal.aborted) return Promise.reject(new DOMException("Aborted", "AbortError"));
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => reject(new DOMException("Aborted", "AbortError"));
    signal.addEventListener("abort", onAbort, { once: true });
    promise.then(
      (value) => {
        signal.removeEventListener("abort", onAbort);
        resolve(value);
      },
      (error: unknown) => {
        signal.removeEventListener("abort", onAbort);
        reject(error instanceof Error ? error : new Error(String(error)));
      },
    );
  });
}

export function createAnthropicProvider(options: AnthropicProviderOptions): LlmProvider {
  return new AnthropicProvider(options);
}

export class AnthropicProvider implements LlmProvider {
  private readonly apiKey: string;
  private readonly apiFormat: LlmApiFormat;
  private readonly baseUrl: string;
  private readonly timeoutMs: number;
  private readonly streamIdleTimeoutMs: number;
  private readonly streamTotalTimeoutMs: number;
  private readonly defaultMaxTokens: number;
  private readonly zeroRetention: boolean;
  private readonly circuitBreaker: CircuitBreaker | undefined;
  private readonly logger: Logger | undefined;
  private readonly sleep: (ms: number) => Promise<void>;
  private readonly fetchFn: typeof globalThis.fetch;

  constructor(options: AnthropicProviderOptions) {
    this.apiKey = options.apiKey;
    this.apiFormat = options.apiFormat ?? "anthropic";
    if (this.apiFormat === "openai-compatible" && !options.baseUrl) {
      throw new Error("An OpenAI-compatible LLM provider needs a baseUrl");
    }
    this.baseUrl = (options.baseUrl ?? AI_LLM_DEFAULT_BASE_URL).replace(/\/$/, "");
    this.timeoutMs = options.timeoutMs ?? AI_LLM_DEFAULT_TIMEOUT_MS;
    this.streamIdleTimeoutMs = options.streamIdleTimeoutMs ?? AI_LLM_STREAM_IDLE_TIMEOUT_MS;
    this.streamTotalTimeoutMs = options.streamTotalTimeoutMs ?? AI_LLM_STREAM_TOTAL_TIMEOUT_MS;
    this.defaultMaxTokens = options.defaultMaxTokens ?? AI_LLM_DEFAULT_MAX_TOKENS;
    this.zeroRetention = options.zeroRetention ?? false;
    this.circuitBreaker = options.circuitBreaker;
    this.logger = options.logger?.child({ component: "ai-llm-provider" });
    this.sleep = options.sleep ?? defaultSleep;
    this.fetchFn = options.fetch ?? globalThis.fetch.bind(globalThis);
  }

  async generate(input: LlmGenerateInput): Promise<LlmGeneration> {
    const attemptAll = async (): Promise<LlmGeneration> => {
      let lastError: unknown;

      for (let attempt = 1; attempt <= AI_LLM_MAX_ATTEMPTS; attempt += 1) {
        try {
          return await this.attemptGenerate(input);
        } catch (error) {
          lastError = error;
          if (
            !isTransientLlmFailure(error) ||
            attempt === AI_LLM_MAX_ATTEMPTS ||
            input.signal?.aborted
          ) {
            throw error;
          }

          const delay = backoffDelayMs(attempt);
          this.logger?.warn(
            {
              model: input.model,
              attempt,
              max_attempts: AI_LLM_MAX_ATTEMPTS,
              delay_ms: Math.round(delay),
              kind: error instanceof LlmProviderError ? error.kind : "unknown",
              status: error instanceof LlmProviderError ? error.status : undefined,
            },
            "AI generation failed; retrying",
          );
          await this.sleep(delay);
        }
      }

      throw lastError;
    };

    if (!this.circuitBreaker) return attemptAll();

    try {
      return await this.circuitBreaker.execute(input.circuitKey ?? "default", attemptAll);
    } catch (error) {
      if (error instanceof CircuitOpenError) {
        throw new LlmProviderError(
          "The AI provider is unreachable; requests are paused while it recovers",
          503,
          "circuit_open",
        );
      }
      throw error;
    }
  }

  /**
   * Stream one generation. Three deadlines keep a stalled provider from holding a socket (and the
   * request that consumes it) open forever: `timeoutMs` until the headers arrive, then
   * `streamIdleTimeoutMs` between chunks and `streamTotalTimeoutMs` end to end, each until the body
   * is fully read. Any of them aborts the request and surfaces as a `timeout` LlmProviderError
   * from the generator. A consumer that stops early cancels the body, which frees the connection.
   */
  async *stream(input: LlmGenerateInput): AsyncGenerator<LlmStreamEvent, void, unknown> {
    const controller = new AbortController();
    const deadline: StreamDeadline = { controller, reason: null };
    const abortFor = (reason: StreamDeadline["reason"]) => () => {
      deadline.reason ??= reason;
      controller.abort();
    };
    const connectTimer = setTimeout(abortFor("connect"), this.timeoutMs);
    const totalTimer = setTimeout(abortFor("total"), this.streamTotalTimeoutMs);
    const onCallerAbort = abortFor("cancelled");
    if (input.signal?.aborted) onCallerAbort();
    else input.signal?.addEventListener("abort", onCallerAbort, { once: true });

    try {
      // Cancelled before the request went out: nothing was asked for, so nothing to report.
      if (input.signal?.aborted) return;
      let response: Response;
      try {
        response = await this.fetchFn(this.endpoint(), {
          method: "POST",
          headers: { ...this.headers(), accept: "text/event-stream" },
          body: JSON.stringify(this.body(input, true)),
          signal: controller.signal,
        });
      } catch (error) {
        // The caller left while the request was in flight: no answer was received to report.
        if (input.signal?.aborted) return;
        throw this.transportError(error, controller, input);
      } finally {
        clearTimeout(connectTimer);
      }

      if (!response.ok) throw await this.httpError(response);
      if (!response.body) {
        throw new LlmProviderError("AI provider returned an empty stream", 503, "network");
      }

      yield* this.apiFormat === "openai-compatible"
        ? this.readOpenAiSse(response.body, input, deadline)
        : this.readSse(response.body, input, deadline);
    } finally {
      clearTimeout(connectTimer);
      clearTimeout(totalTimer);
      input.signal?.removeEventListener("abort", onCallerAbort);
    }
  }

  /**
   * One read from a stream body, bounded by the idle timeout and by the stream's abort signal (the
   * total timeout). Raced rather than left to the fetch implementation: a body is not guaranteed
   * to error when its request's signal aborts.
   */
  private async readChunk(reader: ChunkReader, deadline: StreamDeadline): Promise<Chunk> {
    const { signal } = deadline.controller;
    let idleTimer: ReturnType<typeof setTimeout> | undefined;
    let onAbort: (() => void) | undefined;
    const stalled = new Promise<Chunk>((resolve, reject) => {
      // The caller's cancellation is not a failure: end the body so the reader reports what arrived.
      onAbort = () =>
        deadline.reason === "cancelled"
          ? resolve({ done: true })
          : reject(this.streamTimeoutError(deadline));
      if (signal.aborted) {
        onAbort();
        return;
      }
      signal.addEventListener("abort", onAbort, { once: true });
      idleTimer = setTimeout(() => {
        deadline.reason ??= "idle";
        deadline.controller.abort();
      }, this.streamIdleTimeoutMs);
    });
    try {
      return await Promise.race([reader.read(), stalled]);
    } finally {
      clearTimeout(idleTimer);
      if (onAbort) signal.removeEventListener("abort", onAbort);
    }
  }

  private streamTimeoutError(deadline: StreamDeadline): LlmProviderError {
    const message =
      deadline.reason === "idle"
        ? `AI stream stalled: nothing received for ${this.streamIdleTimeoutMs}ms`
        : `AI stream did not finish within ${this.streamTotalTimeoutMs}ms`;
    return new LlmProviderError(message, 504, "timeout");
  }

  /** Release a stream body: cancel it (frees the socket when it did not end) and drop the lock. */
  private async closeReader(reader: ChunkReader): Promise<void> {
    try {
      await reader.cancel();
    } catch {
      // Already errored or closed: nothing left to free.
    }
    reader.releaseLock();
  }

  private endpoint(): string {
    return `${this.baseUrl}${this.apiFormat === "openai-compatible" ? OPENAI_COMPATIBLE_PATH : "/messages"}`;
  }

  private headers(): Record<string, string> {
    if (this.apiFormat === "openai-compatible") return openAiHeaders(this.apiKey);
    return {
      "x-api-key": this.apiKey,
      "anthropic-version": AI_LLM_API_VERSION,
      "content-type": "application/json",
    };
  }

  private body(input: LlmGenerateInput, stream: boolean): Record<string, unknown> {
    if (this.apiFormat === "openai-compatible") {
      return {
        ...openAiRequestBody(input, input.maxTokens ?? this.defaultMaxTokens, stream),
        ...routingPrivacy(this.baseUrl),
      };
    }
    const body: Record<string, unknown> = {
      model: input.model,
      max_tokens: input.maxTokens ?? this.defaultMaxTokens,
      messages: [{ role: "user", content: input.prompt }],
      stream,
    };
    if (input.system) body.system = input.system;
    // Zero retention is a workspace-level agreement, not a per-request header. When a deployment
    // opts in, the one field the provider retains for abuse monitoring is never sent.
    if (!this.zeroRetention && input.userId) {
      body.metadata = { user_id: input.userId };
    }
    return body;
  }

  private async attemptGenerate(input: LlmGenerateInput): Promise<LlmGeneration> {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), this.timeoutMs);
    // The caller's deadline aborts the same request; it is reported the same way as our own timeout.
    const abortForCaller = () => controller.abort();
    if (input.signal?.aborted) controller.abort();
    input.signal?.addEventListener("abort", abortForCaller, { once: true });

    // The timeout covers the whole call -- the body as well as the headers. A provider that sends
    // headers and then stalls would otherwise hold the socket and the caller's request open.
    let json: unknown;
    try {
      let response: Response;
      try {
        response = await this.fetchFn(this.endpoint(), {
          method: "POST",
          headers: this.headers(),
          body: JSON.stringify(this.body(input, false)),
          signal: controller.signal,
        });
      } catch (error) {
        throw this.transportError(error, controller, input);
      }

      if (!response.ok) throw await this.httpError(response);

      try {
        json = await untilAborted(response.json(), controller.signal);
      } catch (error) {
        if (controller.signal.aborted) {
          void response.body?.cancel().catch(() => undefined);
          throw this.transportError(error, controller, input);
        }
        throw new LlmProviderError("AI provider returned an unreadable response", 503, "network");
      }
    } finally {
      clearTimeout(timeoutId);
      input.signal?.removeEventListener("abort", abortForCaller);
    }

    if (this.apiFormat === "openai-compatible") {
      const data = json as OpenAiChatResponse;
      return {
        content: openAiResponseText(data),
        model: data.model ?? input.model,
        usage: openAiUsage(data.usage),
        stopReason: openAiStopReason(data),
      };
    }

    const data = json as AnthropicMessageResponse;
    const usage = usageFrom(data.usage);
    return {
      content: extractText(data),
      model: data.model,
      usage,
      stopReason: data.stop_reason ?? null,
    };
  }

  /** Distinguish a timeout (our own abort) from a network failure, like the ERPNext client. */
  private transportError(
    error: unknown,
    controller: AbortController,
    input: LlmGenerateInput,
  ): LlmProviderError {
    const aborted =
      controller.signal.aborted || (error instanceof Error && error.name === "AbortError");
    return aborted
      ? new LlmProviderError(`AI generation timed out after ${this.timeoutMs}ms`, 504, "timeout")
      : new LlmProviderError(
          error instanceof Error ? error.message : "AI generation failed",
          503,
          "network",
        );
  }

  private async httpError(response: Response): Promise<LlmProviderError> {
    let data: unknown;
    const contentType = response.headers.get("Content-Type") ?? "";
    try {
      data = contentType.includes("json") ? await response.json() : await response.text();
    } catch {
      data = null;
    }
    return new LlmProviderError(
      extractErrorMessage(data),
      response.status,
      "http",
      this.sanitize(data),
      this.apiKey,
    );
  }

  /**
   * Redact known-sensitive keys, then scrub any literal copy of our own credential. The provider
   * echoes parts of the request into some error bodies, so key-name redaction alone is not enough.
   */
  private sanitize(data: unknown): unknown {
    const redacted =
      data !== null && typeof data === "object" && !Array.isArray(data)
        ? redactPayload(data as Record<string, unknown>)
        : data;
    return scrubSecret(redacted, this.apiKey);
  }

  /**
   * Parse the provider's SSE stream. Text deltas are yielded as they arrive; usage and stop reason
   * are accumulated from `message_start` and `message_delta` and carried on the final `done` event.
   */
  private async *readSse(
    body: ReadableStream<Uint8Array>,
    input: LlmGenerateInput,
    deadline: StreamDeadline,
  ): AsyncGenerator<LlmStreamEvent> {
    const reader = body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    let text = "";
    let inputTokens = 0;
    let outputTokens = 0;
    let stopReason: string | null = null;
    let model: string | null = null;
    let finished = false;

    try {
      for (;;) {
        const { done, value } = await this.readChunk(reader, deadline);
        if (done) break;
        buffer += decoder.decode(value, { stream: true });

        let boundary: number;
        while ((boundary = buffer.indexOf("\n\n")) !== -1) {
          const block = buffer.slice(0, boundary);
          buffer = buffer.slice(boundary + 2);
          const dataLine = block.split("\n").find((line) => line.startsWith("data:"));
          if (!dataLine) continue;
          const raw = dataLine.slice("data:".length).trim();
          if (!raw) continue;

          let payload: AnthropicStreamEvent;
          try {
            payload = JSON.parse(raw) as AnthropicStreamEvent;
          } catch {
            continue;
          }

          if (payload.type === "error") {
            const message = payload.error?.message ?? "AI provider stream error";
            throw new LlmProviderError(message, 500, "http", payload.error, this.apiKey);
          }
          if (payload.type === "message_start") {
            inputTokens = usageFrom(payload.message?.usage).inputTokens;
            model = payload.message?.model ?? model;
          } else if (payload.type === "content_block_delta") {
            const delta = payload.delta?.type === "text_delta" ? (payload.delta.text ?? "") : "";
            if (delta) {
              text += delta;
              yield { type: "delta", delta, text };
            }
          } else if (payload.type === "message_delta") {
            // message_delta.usage.output_tokens is the cumulative running total.
            outputTokens = usageFrom(payload.usage).outputTokens;
            stopReason = payload.delta?.stop_reason ?? stopReason;
          } else if (payload.type === "message_stop") {
            finished = true;
            yield {
              type: "done",
              text,
              usage: { inputTokens, outputTokens, totalTokens: inputTokens + outputTokens },
              stopReason,
              model: model ?? "unknown",
            };
          }
        }
      }

      // A truncated stream (no message_stop) still yields what it received. A cancelled one never
      // got the final output count (it arrives with message_delta), so it is estimated rather than
      // committing zero for tokens the provider did generate.
      if (!finished) {
        const cancelled = deadline.reason === "cancelled";
        if (cancelled) {
          inputTokens ||= estimateTokens((input.system?.length ?? 0) + input.prompt.length);
          outputTokens ||= estimateTokens(text.length);
        }
        yield {
          type: "done",
          text,
          usage: { inputTokens, outputTokens, totalTokens: inputTokens + outputTokens },
          stopReason: cancelled ? "cancelled" : stopReason,
          model: model ?? "unknown",
        };
      }
    } finally {
      await this.closeReader(reader);
    }
  }

  /**
   * Parse an OpenAI-compatible SSE stream: `data: {chunk}` lines ending in `data: [DONE]`. Usage
   * arrives on the last chunk (`stream_options.include_usage`). A provider that never reports it
   * would let a streamed answer go un-metered, so the `done` event then falls back to a
   * four-characters-per-token estimate rather than committing zero to the school's quota.
   */
  private async *readOpenAiSse(
    body: ReadableStream<Uint8Array>,
    input: LlmGenerateInput,
    deadline: StreamDeadline,
  ): AsyncGenerator<LlmStreamEvent> {
    const reader = body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    let text = "";
    let usage: LlmUsage | null = null;
    let stopReason: string | null = null;
    let model: string | null = null;

    const done = (): LlmStreamEvent => {
      const final = usage ?? {
        inputTokens: estimateTokens((input.system?.length ?? 0) + input.prompt.length),
        outputTokens: estimateTokens(text.length),
        totalTokens: 0,
      };
      final.totalTokens = final.inputTokens + final.outputTokens;
      const reason = deadline.reason === "cancelled" ? "cancelled" : stopReason;
      return { type: "done", text, usage: final, stopReason: reason, model: model ?? input.model };
    };

    try {
      for (;;) {
        const { done: ended, value } = await this.readChunk(reader, deadline);
        if (ended) break;
        buffer += decoder.decode(value, { stream: true });

        let newline: number;
        while ((newline = buffer.indexOf("\n")) !== -1) {
          const line = buffer.slice(0, newline).trim();
          buffer = buffer.slice(newline + 1);
          if (!line.startsWith("data:")) continue;
          const raw = line.slice("data:".length).trim();
          if (!raw) continue;
          if (raw === "[DONE]") {
            yield done();
            return;
          }

          let chunk: OpenAiStreamChunk;
          try {
            chunk = JSON.parse(raw) as OpenAiStreamChunk;
          } catch {
            continue;
          }

          if (chunk.error) {
            const message = chunk.error.message ?? "AI provider stream error";
            throw new LlmProviderError(message, 500, "http", chunk.error, this.apiKey);
          }
          model = chunk.model ?? model;
          if (chunk.usage) usage = openAiUsage(chunk.usage);
          const choice = chunk.choices?.[0];
          stopReason = choice?.finish_reason ?? stopReason;
          const delta = choice?.delta?.content ?? "";
          if (delta) {
            text += delta;
            yield { type: "delta", delta, text };
          }
        }
      }

      // A truncated stream (no [DONE]) still yields what it received.
      yield done();
    } finally {
      await this.closeReader(reader);
    }
  }
}
