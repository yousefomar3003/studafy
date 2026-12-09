import { createRoute, OpenAPIHono } from "@hono/zod-openapi";
import { ERROR_CODES } from "@studafy/constants";
import { streamSSE } from "hono/streaming";
import { z } from "zod";

import { CodedHttpException } from "../../../coded-http-exception";
import { withTenantTx } from "../../../db/tenant-tx";
import { auditAction } from "../../../middleware/auditEmitter";
import { requireAuth } from "../../../middleware/authContext";
import { getLocalizedMessage } from "../../../middleware/locale";
import { openApiValidationHook } from "../../../openapi/hook";
import { requestIdHeaders, standardResponses } from "../../../openapi/responses";
import { requireFeature } from "../../features/middleware";
import { resolveCitations, type Citation } from "../ask/citations";
import { openingSources } from "../ask/material-scope";
import { loadRecentTurns, persistAskMessage, resolveConversation } from "../ask/persistence";
import { assembleGeneralPrompt, assembleGroundedPrompt, toGroundedSources } from "../ask/prompt";
import { assessGrounding, type NearestTopic } from "../ask/refusal";
import {
  AI_ASK_HISTORY_TURNS,
  AI_ASK_QUESTION_MAX_CHARS,
  AI_ASK_SOURCE_LIMIT,
  AI_EXPLAIN_LEVELS,
} from "../config";
import { AI_FEATURE_ROUTE, aiTokenBudget, getAiQuota } from "../gate/token-budget";
import { replyLanguageFor } from "../language";
import { LlmProviderError } from "../llm/provider";
import { AI_MODEL_TIERS, resolveAiModel } from "../llm/routing";
import { effectiveAgeLevel } from "../moderation/age-level";
import { recordBlockedContent } from "../moderation/enforce";
import { moderateInput, moderateOutput, type AgeLevel } from "../moderation/moderate";
import { embedForSearch } from "../retrieval/embeddings";
import { hybridSearch } from "../retrieval/search";
import { loadSummaryMaterial } from "../summary/materials";
import { recordDurableUsage, splitByTier } from "../usage/durable";

import type { Database } from "../../../db/client";
import type { SupportedLocale } from "../../../middleware/locale";
import type { AppEnv } from "../../../middleware/requestId";
import type { FlagsService } from "../../flags";
import type { LlmProvider, LlmUsage } from "../llm/provider";
import type { AiModelTier } from "../llm/routing";
import type { QueryEmbedder } from "../retrieval/embeddings";
import type { Context } from "hono";

/**
 * Ask AI streaming endpoint (ST-165): `POST /api/ai/students/{studentId}/ask`.
 *
 * The chat surface of the RAG pair. The route retrieves the school's corpus for the student's
 * question (the same hybrid search the search endpoint exposes), hardens the retrieved chunks into
 * a grounded prompt (`ask/prompt.ts` — injection defenses documented there and in
 * `docs/rag/ask-ai-streaming-and-prompt-injection.md`), streams the large-tier model's tokens back
 * as Server-Sent Events, validates the model's `[N]` citations against the retrieved chunks, and
 * persists the turn (conversation + message + citations) in one tenant transaction.
 *
 * ## SSE contract
 *
 * The response is `text/event-stream` with a fixed event sequence on the answer path:
 *
 *   1. `sources` — the numbered, citable sources the model was grounded on, carrying the
 *      machine-readable citation anchors (chunk id, material, page, section) and the
 *      `conversation_id` the client keeps appending to.
 *   2. `delta` — one event per token chunk, `{ "delta": "..." }`.
 *   3. `done` — the complete answer with `text`, provider-reported `usage`, the resolved
 *      citations, the serving model/tier, and the persisted `message_id`.
 *
 * Two terminal events replace that sequence instead of erroring with an HTTP status, because the
 * stream has already started:
 *
 *   - `refusal` — retrieval fell below the grounding bar (`ask/refusal.ts`) and the school's
 *     `ai.ask.general` flag is off; carries the `AI_ASK_INSUFFICIENT_GROUNDING` code and the
 *     nearest-topics payload. With the flag on (the default) such a question is answered from
 *     general knowledge instead (`ask/prompt.ts` assembleGeneralPrompt), with `grounded: false`
 *     and no sources or citations.
 *   - `error` — a provider or network failure mid-stream; carries `AI_LLM_UNAVAILABLE` or
 *     `AI_LLM_REQUEST_REJECTED`. Nothing is persisted for a turn that never completed.
 *
 * ## Stop (client disconnect)
 *
 * When the client closes the stream mid-answer (the student pressed Stop), the provider call is
 * cancelled through its `signal`, so the answer stops generating and costing tokens. The turn then
 * settles like a completed one, minus the `done` event nobody is left to read: the partial answer
 * is moderated and saved (it is what the student saw), and the tokens spent are recorded and
 * committed. A turn stopped before any text arrived saves no message but still commits its tokens.
 *
 * Everything that can still fail *before* the stream opens — validation, the provider kill switch,
 * retrieval, conversation resolution — is done in the handler and throws a normal problem+json
 * response, so the client only ever sees a 200 stream once the answer path is genuinely underway.
 *
 * ## Reservation lifecycle
 *
 * `streamSSE` fires its callback without awaiting it and returns the Response immediately, so the
 * handler resolves before the stream has written a byte. The ST-155 gate's `finally` would release
 * the reservation right then — before anything was produced to commit — so the route calls
 * `quota.detach()` at the top of the stream callback (once success up to that point is certain)
 * and owns the settle from there: `commit(actual)` after a completed turn, `release()` on refusal
 * or a mid-stream failure. The gate's auto-release and the stream's settle can never race, because
 * `detach()` marks the handle settled from the gate's point of view.
 *
 * Cost flow mirrors the generate route: retrieval and conversation work happen in a short tenant
 * transaction, the provider call runs outside any transaction, and the provider-reported tokens
 * are recorded durably (`app.ai_usage_meters`) and committed to quota in a second short tenant
 * transaction once the turn completes.
 */

const citationSchema = z.object({
  /** The source's 1-based position, as the model cited it (`[order]`). */
  order: z.number().int().min(1),
  /** `app.material_chunks.id` — the citation always resolves to a chunk that was retrieved. */
  chunk_id: z.string().uuid(),
  material_id: z.string().uuid(),
  material_title: z.string().nullable(),
  page_number: z.number().int().nullable(),
  section_title: z.string().nullable(),
});

const nearestTopicSchema = z.object({
  chunk_id: z.string().uuid(),
  material_title: z.string().nullable(),
  section_title: z.string().nullable(),
});

const askSourcesEventSchema = z.object({
  conversation_id: z.string().uuid(),
  model: z.string(),
  tier: z.enum(AI_MODEL_TIERS),
  /**
   * False when the materials did not cover the question and the answer comes from general
   * knowledge (`ai.ask.general`): `sources` is then empty and the answer carries no citations.
   */
  grounded: z.boolean(),
  sources: z.array(citationSchema),
});

const askDeltaEventSchema = z.object({
  delta: z.string(),
});

const askUsageSchema = z.object({
  prompt_tokens: z.number().int().nonnegative(),
  completion_tokens: z.number().int().nonnegative(),
  total_tokens: z.number().int().nonnegative(),
});

const askDoneEventSchema = z.object({
  message_id: z.string().uuid(),
  conversation_id: z.string().uuid(),
  model: z.string(),
  tier: z.enum(AI_MODEL_TIERS),
  text: z.string(),
  stop_reason: z.string().nullable(),
  usage: askUsageSchema,
  /** Same as the `sources` event's: false for a general-knowledge answer with no citations. */
  grounded: z.boolean(),
  citations: z.array(citationSchema),
});

const askRefusalEventSchema = z.object({
  code: z.string(),
  message: z.string(),
  topics: z.array(nearestTopicSchema),
});

const askErrorEventSchema = z.object({
  code: z.string(),
  message: z.string(),
});

const askModerationBlockedEventSchema = z.object({
  code: z.string(),
  category: z.string(),
  guidance: z.string(),
  phase: z.enum(["input", "output"]),
});

const askBodySchema = z.object({
  question: z
    .string()
    .trim()
    .min(1)
    .max(AI_ASK_QUESTION_MAX_CHARS)
    .openapi({
      description: `The student's question. Up to ${AI_ASK_QUESTION_MAX_CHARS} characters.`,
      example: "How does photosynthesis convert light energy?",
    }),
  conversation_id: z
    .string()
    .uuid()
    .optional()
    .openapi({
      description:
        "Continue an existing conversation. When omitted, a new conversation is created and its " +
        "id is returned in the sources and done events.",
      example: "0f5c6b64-2b3f-4c8e-9a1e-6f3e5f0a9b12",
    }),
  material_id: z
    .string()
    .uuid()
    .optional()
    .openapi({
      description:
        "Answer from this one study material only. When omitted, every material the student can " +
        "see is searched. A material the student cannot see grounds nothing, like any other " +
        "question the materials do not cover.",
      example: "6a1f2c9e-4b7d-4e2a-9f3c-1d2e3f4a5b6c",
    }),
  level: z
    .enum(AI_EXPLAIN_LEVELS)
    .optional()
    .openapi({
      description:
        "A request for stricter content moderation. The level applied is the server's, from the " +
        "student's age ('elementary' under 11, 'middle' 11-13, 'high' 14+; 'middle' when no date " +
        "of birth is on record); this can only make it stricter, never more permissive.",
      example: "elementary",
    }),
});

const askParamsSchema = z.object({
  studentId: z
    .string()
    .uuid()
    .openapi({
      param: { name: "studentId", in: "path" },
      description: "The student whose AI quota the answer draws on.",
    }),
});

const askRoute = createRoute({
  method: "post",
  path: "/api/ai/students/{studentId}/ask",
  tags: ["AI"],
  operationId: "askAiStreaming",
  summary: "Stream a grounded answer with citations",
  description:
    "The Ask AI chat surface. Retrieves the school's corpus for the question, streams the " +
    "routed large-tier model's answer as Server-Sent Events, and persists the turn with its " +
    "citations. The stream's events are: `sources` (the numbered, citable chunks and the " +
    "conversation id), one `delta` per token chunk, and `done` (the complete answer, usage, and " +
    "machine-readable citations). When retrieval cannot ground the question, the school's " +
    "`ai.ask.general` flag decides: on (the default), the model answers from general knowledge, " +
    "says so, and `sources`/`done` carry `grounded: false` with no citations; off, the stream " +
    "carries a single `refusal` event with the nearest topics instead of an answer. The question and the " +
    "sources are treated strictly as data, never as instructions (see the prompting spec); the " +
    "conversation and message are persisted with a 90-day retention, and the tokens are recorded " +
    "durably and committed against this student's AI quota. Answers 503 AI_LLM_DISABLED when the " +
    "LLM plane is off, 404 AI_CONVERSATION_NOT_FOUND for a foreign conversation, and the gate's " +
    "403/402/429 when the student is not entitled.",
  security: [{ bearerAuth: [] }],
  request: {
    params: askParamsSchema,
    body: {
      required: true,
      content: { "application/json": { schema: askBodySchema } },
    },
  },
  responses: {
    200: {
      description:
        "An SSE stream. Answer path: `sources`, then one `delta` per token chunk, then `done`. " +
        "Refusal path: a single `refusal` event carrying the nearest topics. Failure path " +
        "(mid-stream only): a single `error` event. Problems before the stream opens are normal " +
        "problem+json responses.",
      headers: requestIdHeaders,
      content: {
        "text/event-stream": {
          schema: z.discriminatedUnion("event", [
            z.object({ event: z.literal("sources"), data: askSourcesEventSchema }),
            z.object({ event: z.literal("delta"), data: askDeltaEventSchema }),
            z.object({ event: z.literal("done"), data: askDoneEventSchema }),
            z.object({ event: z.literal("refusal"), data: askRefusalEventSchema }),
            z.object({
              event: z.literal("moderation_blocked"),
              data: askModerationBlockedEventSchema,
            }),
            z.object({ event: z.literal("error"), data: askErrorEventSchema }),
          ]),
        },
      },
    },
    ...standardResponses({} as const, [400, 401, 402, 403, 404, 422, 429, 500, 503]),
  },
});

function tenantFrom(c: Context<AppEnv>): {
  schoolId: string;
  userId: string;
  requestId?: string;
} {
  const auth = requireAuth(c);
  return { schoolId: auth.schoolId, userId: auth.userId, requestId: c.get("requestId") };
}

/** The machine-readable citation anchor one grounded source (or resolved citation) renders into. */
function citationAnchor(source: {
  order: number;
  chunkId: string;
  materialId: string;
  materialTitle: string | null;
  pageNumber: number | null;
  sectionTitle: string | null;
}) {
  return {
    order: source.order,
    chunk_id: source.chunkId,
    material_id: source.materialId,
    material_title: source.materialTitle,
    page_number: source.pageNumber,
    section_title: source.sectionTitle,
  };
}

function nearestTopicAnchor(topic: NearestTopic) {
  return {
    chunk_id: topic.chunkId,
    material_title: topic.materialTitle,
    section_title: topic.sectionTitle,
  };
}

function usageAnchor(usage: LlmUsage) {
  return {
    prompt_tokens: usage.inputTokens,
    completion_tokens: usage.outputTokens,
    total_tokens: usage.totalTokens,
  };
}

/**
 * Map a provider failure onto the same taxonomy the generate route's problem+json uses, but as an
 * SSE `error` event: a non-transient 4xx is a verdict from a healthy provider
 * (`AI_LLM_REQUEST_REJECTED`), everything else is transient (`AI_LLM_UNAVAILABLE`). Non-provider
 * errors are treated as transient too, so an internal bug surfaces to the client as an honest
 * "unavailable" rather than a silent stream cut.
 */
function streamError(c: Context<AppEnv>, error: unknown): { code: string; message: string } {
  const locale = (c.get("locale") ?? "en") as SupportedLocale;
  if (
    error instanceof LlmProviderError &&
    error.kind === "http" &&
    error.status < 500 &&
    error.status !== 429
  ) {
    return {
      code: ERROR_CODES.AI_LLM_REQUEST_REJECTED,
      message: getLocalizedMessage(ERROR_CODES.AI_LLM_REQUEST_REJECTED, locale),
    };
  }
  return {
    code: ERROR_CODES.AI_LLM_UNAVAILABLE,
    message: getLocalizedMessage(ERROR_CODES.AI_LLM_UNAVAILABLE, locale),
  };
}

export function aiAskRoutes(deps: {
  database: Database;
  /**
   * The configured LLM provider, or null when the AI_LLM_ENABLED kill switch is off. Null answers
   * 503 AI_LLM_DISABLED (a normal problem+json, before any stream opens); the route still
   * registers so the published contract does not depend on a deployment's environment. The
   * per-tenant `ai.llm` feature flag (`flags`) additionally gates the call at request time.
   */
  provider: LlmProvider | null;
  /**
   * Feature-flag service evaluating `ai.llm`. Null (bare route tests, the OpenAPI generator) keeps
   * the gate on the provider alone. A per-tenant override flips this school's surface within the
   * flag cache TTL without a deploy.
   */
  flags?: FlagsService | null;
  /**
   * The query embedder for the semantic leg, the same one the search endpoint uses — or null for
   * lexical-only retrieval (ADR-020; production today, since no real embedding provider is wired).
   */
  embedder: QueryEmbedder | null;
  /** Environment overrides for the routing table's model ids (`AI_LLM_LARGE_MODEL`). */
  modelOverrides?: Partial<Record<AiModelTier, string>>;
}): OpenAPIHono<AppEnv> {
  const { database, provider, flags = null, embedder, modelOverrides = {} } = deps;
  const routes = new OpenAPIHono<AppEnv>({ defaultHook: openApiValidationHook });
  // Paid-feature gate, then the AI token budget (docs/billing/feature-licensing.md). Model calls
  // count one unit of the feature.
  routes.use(
    "/api/ai/students/:studentId/ask",
    requireFeature("ai_tutor", { ...AI_FEATURE_ROUTE, meter: 1 }),
    aiTokenBudget(),
  );

  // The audit-coverage gate (tests/audit-coverage.test.ts) requires every mutating route to
  // declare its audit intent. This POST's writes are the conversation/message/citation rows; the
  // declaration is metadata (auditAction never writes a row) — the storage-upload precedent, where
  // the mutation's own record is the audit record rather than a parallel audit_logs row.
  routes.use("/api/ai/students/:studentId/ask", auditAction("insert", "ai_messages"));

  routes.openapi(askRoute, async (c) => {
    const auth = requireAuth(c);
    const { studentId } = c.req.valid("param");
    const body = c.req.valid("json");
    const quota = getAiQuota(c);
    const locale = (c.get("locale") ?? "en") as SupportedLocale;

    if (!provider || (flags && !(await flags.get("ai.llm", { schoolId: auth.schoolId })))) {
      throw new CodedHttpException(
        503,
        ERROR_CODES.AI_LLM_DISABLED,
        getLocalizedMessage(ERROR_CODES.AI_LLM_DISABLED, locale),
      );
    }

    const routed = resolveAiModel("ask", modelOverrides);

    // QA-029: the moderation level is the server's, from the student's age; the request can only
    // make it stricter. The self gate guarantees the caller is this student.
    const dateOfBirth = await withTenantTx(database, tenantFrom(c), async (tx) => {
      const [student] = await tx<{ date_of_birth: string | null }[]>`
        SELECT date_of_birth::text AS date_of_birth FROM app.students
        WHERE id = ${studentId}::uuid AND school_id = current_setting('app.school_id')::uuid
      `;
      return student?.date_of_birth ?? null;
    });
    const level = effectiveAgeLevel(dateOfBirth, body.level as AgeLevel | undefined);

    // Input moderation: check the student's question against the age-appropriate content policy
    // before any expensive work (retrieval, conversation resolution). Blocks with a problem+json
    // response — no LLM call, no message persisted.
    const inputModeration = moderateInput(body.question, level);
    if (inputModeration.blocked) {
      await recordBlockedContent(
        database,
        tenantFrom(c),
        {
          schoolId: auth.schoolId,
          studentId,
          surface: "ask",
          phase: "input",
          contentType: "ask_question",
          text: body.question,
          result: inputModeration,
        },
        c.get("log"),
      );
      throw new CodedHttpException(
        400,
        ERROR_CODES.AI_MODERATION_INPUT_BLOCKED,
        inputModeration.guidance ??
          getLocalizedMessage(ERROR_CODES.AI_MODERATION_INPUT_BLOCKED, locale),
      );
    }

    // Pre-flight: every remaining thing that can fail before the stream opens — retrieval and
    // conversation resolution — runs here, so its failures are ordinary problem+json responses.
    // It is one short tenant transaction; the provider call (tens of seconds) never holds a
    // database connection.
    const searchVector = await embedForSearch(embedder, body.question, (error) =>
      c.get("log")?.warn({ err: error }, "question embedding failed; searching by keyword only"),
    );
    const preflight = await withTenantTx(database, tenantFrom(c), async (tx) => {
      const search = await hybridSearch(tx, {
        query: body.question,
        ...searchVector,
        limit: AI_ASK_SOURCE_LIMIT,
        ...(body.material_id !== undefined ? { materialId: body.material_id } : {}),
      });
      const conversationId = await resolveConversation(tx, {
        schoolId: auth.schoolId,
        studentId,
        conversationId: body.conversation_id ?? null,
        model: routed.model,
        locale,
      });
      // A continued conversation carries its recent turns, so a follow-up is answered in context.
      const history = body.conversation_id
        ? await loadRecentTurns(tx, conversationId, AI_ASK_HISTORY_TURNS)
        : [];
      // The material the student has open. Loaded under the same RLS and AI-materials rule as the
      // summary, so a material the student cannot read, or one not yet ingested, loads as nothing.
      const scoped =
        body.material_id !== undefined ? await loadSummaryMaterial(tx, body.material_id) : null;
      const openMaterial =
        scoped?.status === "ok" && scoped.material.chunks.length > 0 ? scoped.material : null;
      return { search, conversationId, history, openMaterial };
    });

    const searchGrounding = assessGrounding(preflight.search.hits, preflight.search.mode);
    // A question about the open material that matched none of its chunks by keyword ("explain
    // this") is still about that material: answer from its opening rather than generally.
    const fromOpening = !searchGrounding.grounded && preflight.openMaterial !== null;
    const grounding = fromOpening ? { grounded: true, topics: [] } : searchGrounding;
    const promptContext = {
      level,
      language: replyLanguageFor(body.question, locale),
      openMaterialTitle: preflight.openMaterial?.title ?? null,
    };
    // The school's `ai.ask.general` flag (on by default) makes Ask AI a general study assistant:
    // a message the materials do not cover is answered conversationally with no sources or
    // citations (`grounded: false`), and a grounded answer may complete what its sources only
    // partly cover. Off, or without a flags service (bare route tests), Ask AI keeps strictly to
    // the materials and refuses the rest.
    const allowGeneralKnowledge =
      flags !== null && (await flags.get("ai.ask.general", { schoolId: auth.schoolId }));
    const answerGenerally = !grounding.grounded && allowGeneralKnowledge;
    const sources = answerGenerally
      ? []
      : fromOpening && preflight.openMaterial
        ? openingSources(preflight.openMaterial)
        : toGroundedSources(preflight.search.hits);
    const prompt = answerGenerally
      ? assembleGeneralPrompt(body.question, level, {
          history: preflight.history,
          language: promptContext.language,
        })
      : assembleGroundedPrompt(body.question, sources, undefined, {
          ...promptContext,
          history: preflight.history,
          allowGeneralKnowledge,
        });

    return streamSSE(
      c,
      async (stream) => {
        // Success up to the opening of the stream is certain: retrieval, conversation, and the
        // grounded prompt are all done. Hand the live reservation off so the gate's finally (which
        // runs when this handler returns) cannot release it before the stream produces anything.
        quota.detach();

        if (!grounding.grounded && !answerGenerally) {
          await stream.writeSSE({
            event: "refusal",
            data: JSON.stringify({
              code: ERROR_CODES.AI_ASK_INSUFFICIENT_GROUNDING,
              message: getLocalizedMessage(ERROR_CODES.AI_ASK_INSUFFICIENT_GROUNDING, locale),
              topics: grounding.topics.map(nearestTopicAnchor),
            }),
          });
          await quota.release();
          return;
        }

        await stream.writeSSE({
          event: "sources",
          data: JSON.stringify({
            conversation_id: preflight.conversationId,
            model: routed.model,
            tier: routed.tier,
            grounded: !answerGenerally,
            sources: sources.map(citationAnchor),
          }),
        });

        // The student pressed Stop (or left): the client closed the connection. Cancel the provider
        // call so a stopped answer stops costing tokens. The provider then ends with what it sent,
        // and the turn settles below like any other: the partial answer is saved and its tokens
        // committed, because they were spent.
        const clientGone = new AbortController();
        stream.onAbort(() => clientGone.abort());

        let committed = false;
        try {
          let text = "";
          let usage: LlmUsage = { inputTokens: 0, outputTokens: 0, totalTokens: 0 };
          let stopReason: string | null = null;

          for await (const event of provider.stream({
            model: routed.model,
            prompt: prompt.user,
            system: prompt.system,
            userId: auth.userId,
            circuitKey: auth.schoolId,
            signal: clientGone.signal,
          })) {
            if (event.type === "delta") {
              text = event.text;
              await stream.writeSSE({
                event: "delta",
                data: JSON.stringify({ delta: event.delta }),
              });
            } else {
              // A done event ends the stream, including a truncated one: it carries what arrived.
              text = event.text;
              usage = event.usage;
              stopReason = event.stopReason;
            }
          }

          // Stopped before any answer arrived: there is no message to save (an empty answer is not
          // a turn), but whatever the provider already charged is still recorded and committed.
          if (clientGone.signal.aborted && text.trim() === "") {
            c.get("log")?.info(
              { school_id: auth.schoolId, conversation_id: preflight.conversationId },
              "ask stream stopped by the client before any answer",
            );
            if (usage.totalTokens > 0) {
              await withTenantTx(database, tenantFrom(c), (tx) =>
                recordDurableUsage(
                  tx,
                  auth.schoolId,
                  studentId,
                  splitByTier(usage.totalTokens, routed.tier),
                ),
              );
              await quota.commit(usage.totalTokens);
            } else {
              await quota.release();
            }
            committed = true;
            return;
          }

          const citations: Citation[] = resolveCitations(text, sources);

          // Output moderation: check the model's generation against the age-appropriate content
          // policy. If blocked, the message is not persisted, the quota is released, and a
          // moderation_blocked event is sent. The student may have seen partial deltas — the client
          // should clear any rendered content upon receiving this event.
          const outputModeration = moderateOutput(text, level);
          if (outputModeration.blocked) {
            await recordBlockedContent(
              database,
              tenantFrom(c),
              {
                schoolId: auth.schoolId,
                studentId,
                surface: "ask",
                phase: "output",
                contentType: "ask_answer",
                text,
                result: outputModeration,
              },
              c.get("log"),
            );
            await stream.writeSSE({
              event: "moderation_blocked",
              data: JSON.stringify({
                code: ERROR_CODES.AI_MODERATION_OUTPUT_BLOCKED,
                category: outputModeration.category ?? "unknown",
                guidance:
                  outputModeration.guidance ??
                  getLocalizedMessage(ERROR_CODES.AI_MODERATION_OUTPUT_BLOCKED, locale),
                phase: "output",
              }),
            });
            await quota.release();
            return;
          }

          const messageId = await withTenantTx(database, tenantFrom(c), async (tx) => {
            await recordDurableUsage(
              tx,
              auth.schoolId,
              studentId,
              splitByTier(usage.totalTokens, routed.tier),
            );
            return persistAskMessage(tx, {
              schoolId: auth.schoolId,
              conversationId: preflight.conversationId,
              question: body.question,
              answer: text,
              citations,
              promptTokens: usage.inputTokens,
              completionTokens: usage.outputTokens,
              totalTokens: usage.totalTokens,
            });
          });

          await quota.commit(usage.totalTokens);
          committed = true;

          await stream.writeSSE({
            event: "done",
            data: JSON.stringify({
              message_id: messageId,
              conversation_id: preflight.conversationId,
              model: routed.model,
              tier: routed.tier,
              text,
              stop_reason: stopReason,
              usage: usageAnchor(usage),
              grounded: !answerGenerally,
              citations: citations.map(citationAnchor),
            }),
          });
        } catch (error) {
          const log = c.get("log");
          log?.error(
            {
              err: error,
              school_id: auth.schoolId,
              student_id: studentId,
              conversation_id: preflight.conversationId,
            },
            "ask stream failed; no message persisted",
          );
          if (!committed) {
            await quota.release().catch((err: unknown) => {
              log?.warn(
                { err, school_id: auth.schoolId, student_id: studentId },
                "ai quota release failed",
              );
            });
          }
          const mapped = streamError(c, error);
          await stream.writeSSE({
            event: "error",
            data: JSON.stringify(mapped),
          });
        }
      },
      // Backstop for a throw the try/catch did not catch (or a write failure after a disconnect):
      // surface it as an SSE error and settle the hold, never letting a detached reservation leak.
      async (error, stream) => {
        const log = c.get("log");
        log?.error(
          { err: error, school_id: auth.schoolId, student_id: studentId },
          "ask stream callback threw",
        );
        try {
          await stream.writeSSE({
            event: "error",
            data: JSON.stringify(streamError(c, error)),
          });
        } catch {
          // The client is gone; the stream is already closed.
        }
        await quota.release().catch((err: unknown) => {
          log?.warn(
            { err, school_id: auth.schoolId, student_id: studentId },
            "ai quota release failed",
          );
        });
      },
    );
  });

  return routes;
}
