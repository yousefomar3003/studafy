/**
 * AI quota gate configuration (ST-155).
 *
 * These are the default ceilings until `app.plans` carries per-plan AI quotas. The gate accepts
 * overrides at construction time, so a plan-driven budget can be layered on without changing the
 * middleware's shape.
 */

/**
 * Monthly token budget per AI student. It resets every month, including inside a yearly add-on or a
 * school-license seat (see usage/budget-window.ts). 3M chosen 2026-11-13 (about $0.60 a month on
 * Qwen3.5-9B); on Gemma 4 31B a student who spends all of it costs about $0.75-0.90 a month (see the
 * cost constants below).
 */
export const AI_MONTHLY_TOKEN_BUDGET = 3_000_000;

/** How many tokens a request reserves up front while it runs, before it has produced anything. */
export const AI_DEFAULT_RESERVE_TOKENS = 1_000;

/** Redis key prefix for AI quota counters. Keys look like `aiq:{schoolId}:{studentId}:{YYYY-MM-DD}`. */
export const AI_QUOTA_KEY_PREFIX = "aiq";

/**
 * How long past the billing period end a counter key is kept, so a commit that races the period
 * boundary still lands on the window it was reserved against instead of vanishing.
 */
export const AI_QUOTA_PERIOD_GRACE_SECONDS = 300;

/**
 * Default model ids for the LLM gateway (ST-164) small and large tiers. The routing table
 * (`llm/routing.ts`) owns the feature-to-tier mapping; these are the ids a deployment that sets no
 * `AI_LLM_SMALL_MODEL` / `AI_LLM_LARGE_MODEL` override gets — see
 * docs/runbooks/anthropic-provider-config.md before changing them.
 *
 * Small tier: Claude Haiku 4.5, replacing Claude Haiku 3.5 (`claude-3-5-haiku-20241022`), which
 * Anthropic retired on 2026-02-19. Haiku 4.5 does not think unless asked, so the small-tier
 * features' output-token budgets carry over unchanged. Before moving the large tier to a model that
 * always thinks (Claude Opus 5.5), re-size the large-tier budgets: thinking tokens count against
 * `max_tokens`.
 */
export const AI_LLM_DEFAULT_SMALL_MODEL = "claude-haiku-4-5";
export const AI_LLM_DEFAULT_LARGE_MODEL = "claude-sonnet-4-20250514";

/**
 * Worst-case reservation the LLM gateway (ST-164) asks the gate to hold for one generation.
 *
 * The generate route's body caps the prompt and system hint at 8,000 characters each — roughly
 * 2,000 tokens each under the codebase's four-chars-per-token estimate — and caps `maxTokens` at
 * 16,384 output tokens. 24,000 covers that ceiling with margin, so the actual-usage commit (input +
 * output tokens reported by the provider) can never exceed the reservation, which the meter treats
 * as a programmer error.
 */
export const AI_LLM_MAX_RESERVE_TOKENS = 24_000;

/**
 * Retry-After value the generate route sends with 503 AI_LLM_UNAVAILABLE. Mirrors the circuit
 * breaker's default cooldown, so a client that honors it retries around the same time the breaker
 * lets a probe through.
 */
export const AI_LLM_RETRY_AFTER_SECONDS = 30;

/**
 * Ask AI streaming endpoint (ST-165).
 *
 * The ask route reserves the same worst-case hold as /generate (AI_LLM_MAX_RESERVE_TOKENS): its
 * output is the same open-ended, large-tier generation, just delivered as a stream instead of one
 * response body.
 */

/** The student's question. Short — this is a chat turn, not the /generate route's raw prompt field. */
export const AI_ASK_QUESTION_MAX_CHARS = 2000;

/**
 * Minimum cosine similarity between the question and its closest chunk for Ask AI to answer from
 * the materials when no chunk matched the question's keywords (ADR-024, `ask/refusal.ts`). Sized on
 * `google/gemini-embedding-001` at 1536 dimensions, 2026-11-24:
 *   - golden set (one-sentence English chunks): questions scored 0.62-0.82 against their chunk;
 *     the near-topic refusal cases (volcanoes against an earthquake chunk, CRISPR against DNA)
 *     0.52-0.57;
 *   - chunk-length Arabic study text (700-1400 characters, dialect and cross-language questions):
 *     questions 0.535-0.87 against their passage, unrelated questions at most 0.52.
 * 0.55 refuses every unrelated question and the closer half of the near-topic ones, and loses about
 * one question in 25 asked across languages against a long chunk. A near-topic question that passes
 * still meets prompt rule 4 (say so when the sources do not answer). Re-measure with
 * tests/ai-eval/retrieval.integration.test.ts (live-hybrid) when the embedding model changes.
 */
export const AI_ASK_MIN_SEMANTIC_SIMILARITY = 0.55;

/** How many retrieval hits are handed to the model as numbered, citable sources. */
export const AI_ASK_SOURCE_LIMIT = 6;

/**
 * Characters of an open material's opening handed to Ask AI when a question scoped to that
 * material matches none of its chunks by keyword (`ask/material-scope.ts`). ~4 characters per
 * token ≈ 4,000 input tokens: about what six retrieved chunks already cost (6 × ~3,200 chars), so
 * the route's `AI_LLM_MAX_RESERVE_TOKENS` hold still covers the turn.
 */
export const AI_ASK_MATERIAL_MAX_INPUT_CHARS = 16_000;

/**
 * How many earlier turns of a conversation are sent with a follow-up question. Each is clipped to
 * a few hundred characters (`ask/prompt.ts`), so this bounds the added input at a few thousand
 * tokens while keeping enough context for "explain that more simply".
 */
export const AI_ASK_HISTORY_TURNS = 6;

/** Matches the 90-day retention `ai_messages.expires_at` documents (migration 000021). */
export const AI_ASK_MESSAGE_RETENTION_DAYS = 90;

/**
 * Study-material summarizer.
 *
 * The summarize route loads the requested material's ingested text chunks and hands them to the
 * small (fast, cheap) tier as numbered, section-anchored sources. The generation is bounded — a
 * fixed chunk cap and an input-character budget — but the model's output is still open-ended up to
 * the provider's output ceiling, so the route reserves the same worst-case hold as the other
 * generation surfaces (see app.ts, resolveReserveTokens).
 */

/** Maximum number of text chunks fed to the summary model per material, in chunk order. */
export const AI_SUMMARY_CHUNK_LIMIT = 50;

/**
 * The length presets a client can ask a summary for. The source chunks fed to the model are the
 * same for every preset — only the system prompt's length directive and the cache key differ — so
 * a client can offer a preset switch that re-renders from cache after each preset is generated
 * once. `standard` is the default when the body omits `length`.
 */
export const AI_SUMMARY_LENGTHS = ["brief", "standard", "detailed"] as const;
export type AiSummaryLength = (typeof AI_SUMMARY_LENGTHS)[number];
export const AI_SUMMARY_DEFAULT_LENGTH: AiSummaryLength = "standard";

/**
 * Maximum characters of source text handed to the model per material. Applied as a budget to a
 * contiguous prefix of the chunks in order, so the model always sees the material's opening rather
 * than a sparse sample of it. ~4 characters per token ≈ 10,000 input tokens.
 */
export const AI_SUMMARY_MAX_INPUT_CHARS = 40_000;

/** Redis key prefix for summary cache entries. Keys look like `aisum:{studentId}:{materialId}:{length}:{fingerprint}`. */
export const AI_SUMMARY_CACHE_KEY_PREFIX = "aisum";

/** How long a cached summary is served before a repeat request regenerates it. */
export const AI_SUMMARY_CACHE_TTL_SECONDS = 24 * 60 * 60;

/**
 * Quiz generator and grader (ST-167).
 *
 * The generate route loads a bounded prefix of each selected material's ingested chunks (mirroring
 * the summarizer's contiguous-prefix-until-budget approach, extended across up to
 * `AI_QUIZ_MAX_MATERIALS` materials), asks the large tier for a strict-JSON question set, and
 * validates every question against the quiz schema (`quiz/schema.ts`) before persisting it -- an
 * output that fails validation is never stored or returned (see `quiz/parser.ts`). The answer key
 * lives only in `app.quiz_questions`; the generation response carries each question's prompt,
 * options (for MCQ), and citation, never the correct answer, so grading is the only way to learn it.
 *
 * There is deliberately no server-side "regenerate on invalid JSON" retry: a schema failure is
 * treated the same as a transport failure (503, not committed to quota), which keeps the route on
 * the same failure posture the rest of the gateway already uses instead of inventing a second one.
 */

/** Upper bound on how many materials one quiz can be generated from in a single request. */
export const AI_QUIZ_MAX_MATERIALS = 5;

/** Maximum number of text chunks fed to the quiz model per material, in chunk order. */
export const AI_QUIZ_CHUNK_LIMIT_PER_MATERIAL = 20;

/**
 * Maximum characters of source text handed to the model across every selected material combined.
 * Applied as a budget to a contiguous prefix of each material's chunks in order (same rule as
 * `AI_SUMMARY_MAX_INPUT_CHARS`). ~4 characters per token ≈ 7,500 input tokens.
 */
export const AI_QUIZ_MAX_INPUT_CHARS = 30_000;

export const AI_QUIZ_MIN_QUESTIONS = 1;

/** Upper bound on `questionCount`; also the worst case the reservation math below is sized against. */
export const AI_QUIZ_MAX_QUESTIONS = 15;

export const AI_QUIZ_DEFAULT_QUESTIONS = 5;

/**
 * Output-token ceiling passed to the provider: `questionCount` scaled by an estimated cost per
 * question (JSON for a prompt, up to a handful of options, a citation, and either a correct option
 * id or a short-answer key -- roughly 220 tokens), plus a fixed buffer, capped so a request can never
 * ask for more than the reservation covers.
 *
 * Worst case at `AI_QUIZ_MAX_QUESTIONS`: 15 * 220 + 300 = 3,600, comfortably under the 4,096 cap.
 * Combined with the ~7,500-token input budget above, one generation call costs at most ~11,100
 * tokens -- well inside `AI_LLM_MAX_RESERVE_TOKENS` (24,000), so the quiz route reuses that existing
 * reservation rather than defining its own.
 */
export const AI_QUIZ_OUTPUT_TOKENS_PER_QUESTION = 220;
export const AI_QUIZ_OUTPUT_TOKEN_BUFFER = 300;
export const AI_QUIZ_OUTPUT_TOKENS_CEILING = 4096;

/** Maximum length of one submitted answer on the grading endpoint. */
export const AI_QUIZ_ANSWER_MAX_CHARS = 1000;

/**
 * Flashcard deck generator and spaced-repetition reviews (ST-168).
 *
 * The generate route loads a bounded prefix of each selected material's ingested chunks -- reusing
 * the quiz loader (`quiz/materials.ts`'s `loadQuizMaterials`) and therefore the quiz input budgets
 * (`AI_QUIZ_MAX_MATERIALS` / `AI_QUIZ_CHUNK_LIMIT_PER_MATERIAL` / `AI_QUIZ_MAX_INPUT_CHARS`) rather
 * than defining a second, identical loader -- asks the small tier for a strict-JSON card list
 * (term/definition and Q/A), and validates every card against the flashcard schema
 * (`flashcards/schema.ts`) before persisting it. Review scheduling and progress are pure SM-2
 * arithmetic (`flashcards/scheduling.ts`), advanced by the review endpoints with no model call and
 * no quota spend.
 */

export const AI_FLASHCARD_MIN_CARDS = 1;

/** Upper bound on `cardCount`; also the worst case the reservation math below is sized against. */
export const AI_FLASHCARD_MAX_CARDS = 20;

export const AI_FLASHCARD_DEFAULT_CARDS = 10;

/**
 * Output-token ceiling passed to the provider: `cardCount` scaled by an estimated cost per card
 * (JSON for a front and a back, a type, and a citation -- roughly 180 tokens), plus a fixed buffer,
 * capped so a request can never ask for more than the reservation covers.
 *
 * Worst case at `AI_FLASHCARD_MAX_CARDS`: 20 * 180 + 300 = 3,900, under the 4,096 cap. Combined
 * with the ~7,500-token input budget the shared quiz loader enforces, one generation call costs at
 * most ~11,400 tokens -- well inside `AI_LLM_MAX_RESERVE_TOKENS` (24,000), so the deck route reuses
 * that existing reservation rather than defining its own.
 */
export const AI_FLASHCARD_OUTPUT_TOKENS_PER_CARD = 180;
export const AI_FLASHCARD_OUTPUT_TOKEN_BUFFER = 300;
export const AI_FLASHCARD_OUTPUT_TOKENS_CEILING = 4096;

/**
 * Maximum number of due cards one review request returns (GET) or accepts (POST). Bounds the
 * payload a study session can ask for in one call.
 */
export const AI_FLASHCARD_REVIEW_LIMIT = 30;

/**
 * Key-concept extraction (ST-169).
 *
 * The concepts route loads a single material's ingested chunks -- reusing the summarizer's loader
 * (`summary/materials.ts`) and therefore the summary input budgets (`AI_SUMMARY_CHUNK_LIMIT` /
 * `AI_SUMMARY_MAX_INPUT_CHARS`) rather than defining a second, identical loader -- asks the small
 * tier for a strict-JSON concept list, validates every concept against the concepts schema
 * (`concepts/schema.ts`), deterministically merges name-equivalent duplicates
 * (`concepts/merge.ts`), and rejects any concept the grounding validator cannot tie to the corpus
 * (`concepts/grounding.ts`). The extraction is deterministic per material, so it is cached in Redis
 * the same way summaries are, keyed by the same chunk-set fingerprint.
 */

/** Redis key prefix for concept cache entries. Keys look like `aiconc:{studentId}:{materialId}:{fingerprint}`. */
export const AI_CONCEPTS_CACHE_KEY_PREFIX = "aiconc";

/** How long a cached concept list is served before a repeat request regenerates it. */
export const AI_CONCEPTS_CACHE_TTL_SECONDS = 24 * 60 * 60;

/** Upper bound on how many concepts the prompt asks the model to return, and the reservation math's worst case. */
export const AI_CONCEPTS_MAX_CONCEPTS = 30;

/**
 * Output-token ceiling passed to the provider: `AI_CONCEPTS_MAX_CONCEPTS` scaled by an estimated
 * cost per concept (JSON for a name, a one-line explanation, and its source_ids -- roughly 150
 * tokens), plus a fixed buffer, capped so a request can never ask for more than the reservation
 * covers.
 *
 * Worst case: 30 * 150 + 300 = 4,800, capped at 4,096. Combined with the ~10,000-token input budget
 * the summary loader enforces, one generation call costs at most ~14,100 tokens -- inside
 * `AI_LLM_MAX_RESERVE_TOKENS` (24,000), so the concepts route reuses that existing reservation
 * rather than defining its own.
 */
export const AI_CONCEPTS_OUTPUT_TOKENS_PER_CONCEPT = 150;
export const AI_CONCEPTS_OUTPUT_TOKEN_BUFFER = 300;
export const AI_CONCEPTS_OUTPUT_TOKENS_CEILING = 4096;

/**
 * Simplified-explanations endpoint (ST-170).
 *
 * The explain route loads ONE retrieved passage (`app.material_chunks` row) by chunk id and asks
 * the routed large tier to rewrite it in plain language at a selectable age-appropriate level
 * (`AI_EXPLAIN_LEVELS`). The input is a single chunk -- bounded here to
 * `AI_EXPLAIN_MAX_INPUT_CHARS` -- and the output is open-ended prose up to the provider's output
 * ceiling, so the route reserves the same worst-case hold as the other generation surfaces (see
 * app.ts, resolveReserveTokens).
 */

/** The selectable age-appropriate levels the model's tone follows. */
export const AI_EXPLAIN_LEVELS = ["elementary", "middle", "high"] as const;

/**
 * Maximum characters of passage text handed to the model. One retrieval chunk is already capped at
 * the ingest chunker's 800-token budget (~3,200 chars), so this cap only guards against an
 * oversized row. ~4 characters per token ≈ 1,000 input tokens; the open-ended rewrite adds the
 * provider's output ceiling (~4,096 tokens), so one generation is ~5,100 tokens worst case --
 * inside `AI_LLM_MAX_RESERVE_TOKENS` (24,000), which the explain route reuses rather than defining
 * its own reservation.
 */
export const AI_EXPLAIN_MAX_INPUT_CHARS = 4_000;

/**
 * Exam mode (ST-171).
 *
 * The create route validates the requested scope (material count, question count, duration) against
 * `AI_EXAM_*` bounds shared with the generation worker (`@studafy/constants`'s `ai-exam.ts` --
 * producer and consumer must agree on the same numbers, the same reason `QUEUE_NAMES`/`JOB_NAMES`
 * are shared rather than duplicated), creates the `app.exam_sessions` row, and enqueues generation
 * onto `QUEUE_NAMES.AI_EXAM_GENERATION` -- it never calls the model itself. Only the reservation math
 * below (which the worker needs as its `max_tokens` ceiling, and the create route needs to size the
 * quota hold) lives here rather than in the shared package, because it is API-request-shaped
 * (per-request, not a bound both sides validate against).
 */

/**
 * Output-token cost estimate per item, the same class of estimate `AI_QUIZ_OUTPUT_TOKENS_PER_QUESTION`
 * is: ~220 for the item itself (prompt, options, answer key, source id) plus ~80 for its one-to-two
 * sentence explanation of why the right answer is right.
 */
export const AI_EXAM_OUTPUT_TOKENS_PER_ITEM = 300;
export const AI_EXAM_OUTPUT_TOKEN_BUFFER = 500;
/**
 * Sized so the largest exam is never cut short: at `AI_EXAM_MAX_QUESTIONS` (40),
 * 40 * 300 + 500 = 12,500 -- exactly this ceiling. A ceiling below that would truncate a long
 * exam's JSON mid-item, which the worker's validator rejects as a failed generation.
 */
export const AI_EXAM_OUTPUT_TOKENS_CEILING = 12_500;

/**
 * Worst-case cost of one exam generation: `AI_EXAM_MAX_INPUT_CHARS` (60,000 chars ≈ 15,000 tokens)
 * plus the output ceiling above (12,500) ≈ 27,500 tokens, rounded up to 28,000 for the system
 * prompt and the source tags around each chunk. Bigger than every synchronous surface's
 * `AI_LLM_MAX_RESERVE_TOKENS` (24,000), so exam mode sizes its own.
 */
export const AI_EXAM_GENERATION_RESERVE_TOKENS = 28_000;

/**
 * Smart short-answer grading at submit (`exam/answer-judge.ts`): the short answers that still differ
 * from their key after normalization are judged for meaning in ONE batched model call. Each item
 * hands the judge its question, its answer key and the student's answer, clipped to the bounds
 * below; the judge answers one boolean per item.
 *
 * Worst case, at `AI_EXAM_MAX_QUESTIONS` (40) short answers that all mismatch: per item ≈ (400 +
 * 300 + 300 chars) / 4 ≈ 250 tokens plus ~35 of tags ≈ 285, so 40 * 285 ≈ 11,400 input tokens, plus
 * ~600 of system prompt, plus 40 * 16 + 200 = 840 output tokens ≈ 12,840 -- inside
 * `AI_EXAM_GRADING_RESERVE_TOKENS` (13,000).
 */
export const AI_EXAM_GRADING_PROMPT_MAX_CHARS = 400;
/** The answer key is already at most 300 characters (the worker's schema); the student's answer is clipped to match. */
export const AI_EXAM_GRADING_ANSWER_MAX_CHARS = 300;
export const AI_EXAM_GRADING_OUTPUT_TOKENS_PER_ITEM = 16;
export const AI_EXAM_GRADING_OUTPUT_TOKEN_BUFFER = 200;
export const AI_EXAM_GRADING_RESERVE_TOKENS = 13_000;

/**
 * How long submit waits for the judge before keeping the normalized exact-match result. Bounded
 * well under the mobile client's patience: it auto-submits at 00:00, and a submit must never hang or
 * fail because of grading.
 */
export const AI_EXAM_GRADING_TIMEOUT_MS = 10_000;

/**
 * The exam create route's quota hold: generation plus the submit-time grading call, both paid for
 * up front (see below). 28,000 + 13,000 = 41,000.
 */
export const AI_EXAM_MAX_RESERVE_TOKENS =
  AI_EXAM_GENERATION_RESERVE_TOKENS + AI_EXAM_GRADING_RESERVE_TOKENS;

/**
 * Exam quota is charged at create time, in full, rather than metered from the worker's actual token
 * usage after the fact: `AI_EXAM_GENERATION_RESERVE_TOKENS`, plus `AI_EXAM_GRADING_RESERVE_TOKENS`
 * when the exam includes short answers (an MCQ-only exam never calls the judge).
 *
 * Grading is prepaid rather than reserved at submit because a submit must never be refused: the
 * meter refuses a reservation the remaining budget cannot cover (429), and a student who spent the
 * rest of the month's budget while the clock ran would lose the exam they were handing in. So
 * submit keeps the default hold, settles it at zero, and records the judge's real tokens in the
 * durable usage ledger (`usage/durable.ts`) -- the dashboard's cost source -- the same as every other
 * model call.
 *
 * Generation is charged in full rather than metered because the Redis-scripted quota meter
 * (`usage/meter.ts`) reserves and commits within one request/response cycle; an async worker job in
 * a different process cannot settle that same reservation without carrying the meter (and its Lua
 * scripts, and its Redis connection) across the process boundary -- the same class of cross-app
 * sharing `docs/rag/exam-mode.md` explains was deliberately not built for this ticket. So the create
 * route commits the ceiling synchronously, before returning 202: a failed generation is not
 * refunded, and a cheap generation (or a submit whose short answers all matched exactly) is not
 * charged less than its worst case.
 * This is a disclosed trade-off, not an oversight -- see docs/rag/exam-mode.md's "Quota" section.
 */

// ---------------------------------------------------------------------------
// Provider cost constants (ST-155 metrics dashboard)
//
// Per-token pricing by model tier, sourced from the provider's published rate card. The cost
// estimation in usage/costs.ts blends input and output using an empirical ratio to produce a
// single per-token rate. These constants are the single source of truth for dashboard cost
// calculations; reconcile against the provider billing statement monthly.
// ---------------------------------------------------------------------------

// Production runs Gemma 4 31B (google/gemma-4-31b-it) through OpenRouter for both tiers
// (infra/fly/api.toml AI_LLM_*_MODEL), listed at $0.20 input / $0.40 output per 1M tokens
// (checked 2026-11-22; it replaced Qwen3.5-9B on Together AI, whose Arabic was weak). Change these
// together with the models: the Claude defaults in AI_LLM_DEFAULT_*_MODEL cost ~10-60x more.

/** Provider input cost per 1M tokens (USD) for the small tier (Gemma 4 31B on OpenRouter). */
export const AI_COST_INPUT_PER_M_SMALL = 0.2;

/** Provider output cost per 1M tokens (USD) for the small tier. */
export const AI_COST_OUTPUT_PER_M_SMALL = 0.4;

/** Provider input cost per 1M tokens (USD) for the large tier (Gemma 4 31B on OpenRouter). */
export const AI_COST_INPUT_PER_M_LARGE = 0.2;

/** Provider output cost per 1M tokens (USD) for the large tier. */
export const AI_COST_OUTPUT_PER_M_LARGE = 0.4;

/**
 * AI add-on monthly price per student (USD).
 *
 * The per-student charge that appears on the school's Stripe invoice for the AI feature.
 * Used by the metrics dashboard to compute margin (revenue - provider cost) per tenant.
 * Reconcile against Stripe billing statements monthly.
 */
export const AI_ADDON_PRICE_PER_STUDENT_MONTHLY_USD = 12.0;
