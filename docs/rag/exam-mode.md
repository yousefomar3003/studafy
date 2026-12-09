# Exam mode (ST-171)

Timed mock exams over a chosen scope: mixed MCQ/short-answer items generated from the corpus, a
server-enforced timer, scoring (deterministic, plus a bounded AI judge for short answers that mean
the same thing in other words), a per-topic weakness report citing study materials, and a
per-question review with the right answer and a short explanation. Depends on ST-167 (quiz generation), whose grounded-generation pattern (Zod schema →
parser → citation bounds → Postgres CHECK constraint) this reuses structurally. Unlike every other
`/api/ai/*` surface, item-bank generation does not run on the request path — it is heavy (up to 40
items across up to 8 materials), so it runs in a BullMQ worker with its own progress status, per the
ST-171 acceptance criteria.

Code: `apps/api/src/modules/ai/exam/{grading,answer-judge,materials,persistence,report}.ts`,
`apps/api/src/modules/ai/short-answer.ts`, `apps/api/src/modules/ai/routes/exam-routes.ts`,
`apps/workers/src/queues/exam-generation/*`, `db/migrations/000102_create_exam_tables.sql`,
`db/migrations/000279_exam_item_review_and_smart_grading.sql`.

## Naming

`app.exams` and `app.exam_results` already exist (migration `000011`) as the teacher-administered,
scheduled academic exam record — a different owner, different columns, different meaning entirely.
The AI-generated mock-exam tables are named `app.exam_sessions` / `app.exam_items` /
`app.exam_item_options` / `app.exam_item_answers` to avoid that collision. The route factory and its
barrel export are `aiExamRoutes` / `aiExamRoutes`, not `examRoutes` — `apps/api/src/app.ts` already
imports an unrelated `examRoutes` from `./modules/academics` for the real thing.

## Endpoints

| Method | Path                                                 | Purpose                                                                |
| ------ | ---------------------------------------------------- | ---------------------------------------------------------------------- |
| POST   | `/api/ai/students/{studentId}/exams`                 | Validate scope, create the session, enqueue generation. 202.           |
| GET    | `/api/ai/students/{studentId}/exams/{examId}`        | Poll status; content depends on `status`.                              |
| POST   | `/api/ai/students/{studentId}/exams/{examId}/start`  | `ready -> in_progress`: start the server-side timer, reveal items.     |
| POST   | `/api/ai/students/{studentId}/exams/{examId}/submit` | `in_progress -> submitted`: score, persist answers, return the report. |

All four are declared in the OpenAPI document (operation ids `createExam` / `getExam` / `startExam`
/ `submitExam`); this document is the schema and design reference the OpenAPI descriptions point
back to, not a duplicate of them.

### Create

```jsonc
{
  "materialIds": ["0f5c6b64-2b3f-4c8e-9a1e-6f3e5f0a9b12"], // 1..8 materials, no duplicates
  "questionCount": 20, // optional, 5..40, default 20
  "questionTypes": ["mcq", "short_answer"], // optional, default both
  "durationMinutes": 30, // optional, 5..180, default 30
}
```

Response (202): one flat, evolving resource shape — see "GET" below. `status` is `"generating"`;
`items` and `report` are both `null`.

### GET — one resource, evolving by status

The same "one resource, one shape, evolving representation" convention
`finance/reports/routes.ts`'s export-job status endpoint uses. `GET` never mutates the session, so
polling can never start the timer.

```jsonc
{
  "id": "…",
  "status": "generating" | "ready" | "in_progress" | "submitted" | "failed",
  "model": "claude-sonnet-4-20250514",
  "tier": "large",
  "feature": "exam",
  "question_count": 20,
  "duration_minutes": 30,
  "created_at": "…", "started_at": null, "expires_at": null, "submitted_at": null,
  "failure_reason": null,
  "usage": { "input_tokens": 12000, "output_tokens": 3800 }, // null until generation succeeds
  "items": null,   // populated only while in_progress; never carries the answer key
  "report": null,  // populated only once submitted; report.items reviews every item
  "polling_url": "/api/ai/students/{studentId}/exams/{examId}",
}
```

`items` is deliberately **never** populated at `ready` — nothing is visible before the student
commits to starting the clock via `start`. Once `in_progress`, `items` carries every item's prompt,
options, and citation, but never the answer key or the explanation. Once `submitted`, top-level
`items` goes back to `null` and `report` carries both the per-topic result and a per-item review
(`report.items`, see [Report](#report)) — the one place the answer key and the explanations ever
leave the server, and only once the clock can no longer run.

### Start

No body. Transitions `ready -> in_progress`, stamping `started_at` / `expires_at` from the
**server's** clock — the request carries no duration, because the client cannot set or extend either
timestamp through any field it controls. Response is the same resource shape as `GET`, with `items`
populated. 409 `AI_EXAM_INVALID_STATE` from any status other than `ready`.

### Submit

```jsonc
{
  "answers": [
    { "item_id": "…", "answer": "A" },
    { "item_id": "…", "answer": "Cellular respiration" },
  ],
}
```

An item with no entry in `answers` is graded wrong, not skipped. Refused with 409 `AI_EXAM_EXPIRED`
once `now() > expires_at + AI_EXAM_SUBMIT_GRACE_SECONDS` (30 s) — **the server-side timer
enforcement the acceptance criteria ask for**; see [Timer enforcement](#timer-enforcement) for the
grace. The deadline is checked against when the request arrived; the grading below never counts
against the student.
Response is the same resource shape, `status: "submitted"`, `report` populated. Submit runs in three
steps: a short read-only transaction (load, state and expiry checks, deterministic grading), then the
AI judge outside any transaction (at most `AI_EXAM_GRADING_TIMEOUT_MS`, 10 s, and only when a short
answer still mismatches), then one write transaction guarded on `status = 'in_progress'` — a
concurrent second submit loses that guard and gets 409 `AI_EXAM_INVALID_STATE`.

## The exam item schema and the grounded validator

`apps/workers/src/queues/exam-generation/schema.ts` is, deliberately, the same shape as
`apps/api/src/modules/ai/quiz/schema.ts` — the item-bank validator ST-171 asks for is the same
three-layer pattern quiz generation already established, reimplemented in the worker (not imported)
because `apps/workers` cannot depend on `apps/api/src` across the process boundary:

1. **Zod** (`schema.ts`) — the primary validator. mcq: 2-6 options, unique ids, unique
   (case-insensitive) text, `correct_option_id` resolving to a real option. short_answer: a single
   non-empty `correct_answer`. An item failing any of this is rejected in full — generation is
   all-or-nothing. Both types also carry an `explanation` (one or two sentences, in the material's
   language, on why the right answer is right): trimmed and at most 600 characters when present,
   but optional — absent, `null` or blank becomes `null` — because one missing explanation is not
   worth failing a whole exam over, unlike a missing prompt or key.
2. **`parser.ts`** — bounds `source_id` against the sources the prompt actually contained. A
   `source_id` the model invented is caught here even though it is schema-valid on its own.
3. **The database** (migration `000102`) — `ck_exam_items_shape` re-asserts the mcq/short_answer
   mutual exclusion at the storage layer, mirroring `ck_quiz_questions_shape`;
   `ck_exam_items_explanation` (000279) keeps a stored explanation trimmed and non-empty.

A response failing any layer never reaches persistence — the generation job is marked terminal
(session `failed`) rather than retried; see "Generation failures" below.

## Citations

Every item carries exactly one citation — the single material chunk (`material_chunk_id`) it was
grounded on — the same "one citation, high confidence" design quiz uses. Mechanically, this rides the
same numbered-source-block prompting `ask/prompt.ts` / `quiz/prompt.ts` use, reimplemented locally in
`apps/workers/src/queues/exam-generation/prompt.ts` for the same cross-process reason the schema is:
every loaded chunk becomes source `N`, wrapped in `<source-{boundary}>...</source-{boundary}>` under
a fresh per-job random boundary token, and the model tags every item with the `source_id` of the one
source it used.

## Generation: the worker

`apps/workers/src/queues/exam-generation/` consumes `QUEUE_NAMES.AI_EXAM_GENERATION` (job
`JOB_NAMES.GENERATE_EXAM`), one job per `app.exam_sessions` row:

1. **Claim** (`persistence.ts`'s `claimExamSession`) — lock the row `FOR UPDATE`, verify it is still
   `generating`. A duplicate or requeued job whose session already settled is an idempotent no-op —
   generation never runs twice for one session.
2. **Load materials** (`materials.ts`) — the same contiguous-prefix-until-budget chunk loader
   `quiz/materials.ts` uses, reimplemented locally (bound constants shared via
   `@studafy/constants`'s `ai-exam.ts`, since those are plain numbers both the API's request
   validation and the worker's loader must agree on). A material gone missing or un-ingested here is
   a rare TOCTOU race — the API's create route already validated existence/readiness synchronously —
   and is terminal immediately, not retried.
3. **Call the LLM** (`anthropic-client.ts`) — a small, worker-local, non-streaming Anthropic client.
   Not a shared package: see "Why the worker has its own LLM client" below.
4. **Parse and validate** (`schema.ts` / `parser.ts`) — the three-layer validator above. A
   validation failure is terminal immediately, the same "no server-side regenerate-on-invalid-JSON
   retry" posture ST-167's doc documents for its own synchronous path.
5. **Persist** (`persistence.ts`'s `persistExamItemsAndMarkReady`) — insert `exam_items` /
   `exam_item_options`, flip the session to `ready`, store the provider's reported token usage.
   Atomic: a crash between inserting items and flipping status cannot leave orphaned items or a
   `ready` session with none.

### Why the worker has its own LLM client

`apps/workers` has never made a chat-completion call before (its one existing AI queue,
`ai-ingestion`, only does OCR/chunking/embeddings). The natural-looking fix — extract
`apps/api/src/modules/ai/llm/provider.ts` into a shared package both apps import — was deliberately
not done. `apps/workers/src/log.ts`'s `WorkerLogger` already answered this exact "does a second
service need apps/api's infra" question for logging: its header comment explains that extracting a
shared package is "a ticket rather than a side effect" of the feature that first needed it, and
instead ships a small, wire-compatible parallel implementation. `anthropic-client.ts` follows that
precedent: non-streaming only (the worker never streams), no circuit breaker (BullMQ's own per-job
`attempts` + exponential backoff — `EXAM_GENERATION_JOB_OPTIONS` — is the retry unit for a queued
job, the same way every other worker queue in this codebase already relies on job-level retry rather
than an in-process breaker).

Retry policy inside the worker (`worker.ts`): a **transient** LLM failure (timeout, network, 5xx,
429 — `isTransientAnthropicFailure`) rethrows so BullMQ retries, unless this is already the final
attempt (`isFinalAttempt`, imported from `apps/workers/src/queues/reports/report-runner.ts` — the
exact "retry transient, fail permanent on the last attempt" idiom the reports queue already
established), in which case the session is marked `failed` instead. A **non-transient** failure (a
4xx verdict from a healthy provider, or a schema/grounding validation failure) is terminal
immediately regardless of attempt count — retrying a deterministic failure wastes attempts and
delays the client's feedback.

## Timer enforcement

Server-side, across two mutating actions, not embedded in generation:

- `POST .../start` stamps `started_at = clock_timestamp()` and
  `expires_at = clock_timestamp() + make_interval(mins => duration_minutes)` in one guarded `UPDATE
... WHERE status = 'ready'` — atomic, so a double `start` call cannot restart the clock.
- `POST .../submit` refuses with 409 `AI_EXAM_EXPIRED` once
  `now() > expires_at + AI_EXAM_SUBMIT_GRACE_SECONDS` (30 s, `packages/constants/src/ai-exam.ts`),
  checked against the loaded session row before any grading happens. The grace exists because the
  client auto-submits at its own `00:00`: its countdown is only an estimate of the server clock, and
  the request still has to cross the network, so a strict cut-off rejected honest on-time hand-ins.
  It is never shown to the student, so it is not usable working time.
- The mobile client auto-submits **once** at `00:00`. A 4xx answer is terminal (an expired exam
  lands on an "expired" screen, the countdown stops); only a network failure or 5xx is retried, with
  capped exponential backoff (2 s → 30 s, at most 5 retries). Generation-status polling backs off
  3 s → 15 s, pauses while the app is backgrounded, and stops after ~5 minutes behind a "check
  again" button — `GET` is cheap, but an unbounded loop per open screen is not.
- `GET` never mutates state, so refreshing a status page can never start the clock, and there is no
  stored `expired` status — an abandoned, never-submitted session just stays `in_progress` forever,
  the same posture `app.assignment_submissions` takes toward a draft never turned in. Expiry is a
  read-time/submit-time comparison, the same reasoning `app.ai_messages.expires_at` uses (migration
  `000021`) for a marker rather than a state machine.

## Quota

`POST .../exams` holds `AI_EXAM_MAX_RESERVE_TOKENS` (41,000) and commits the exam's worst case **in
full, at create time**, rather than metering the worker's actual token usage after the fact the way
every synchronous AI surface does: `AI_EXAM_GENERATION_RESERVE_TOKENS` (28,000 — 15,000 input plus
the 12,500 output ceiling, `40 items * 300 + 500`, sized so a 40-item exam with explanations is
never truncated), plus `AI_EXAM_GRADING_RESERVE_TOKENS` (13,000) when the exam can have short
answers, prepaying the submit-time judge.

The Redis-scripted quota meter (`ai/usage/meter.ts`) reserves and commits within one request/response
cycle. An async worker job running in a different process cannot settle that same reservation without
carrying the meter (its Lua scripts, its Redis connection) across the process boundary — the same
class of cross-app sharing this document's generation section explains was deliberately not built for
this ticket. So the create route reserves and commits the ceiling synchronously, before returning
202: **a failed generation is not refunded, and a cheap generation is not charged less than its worst
case.** This is a disclosed trade-off, not an oversight — see `apps/api/src/modules/ai/config.ts`'s
`AI_EXAM_MAX_RESERVE_TOKENS` comment. `GET` / `start` / `submit` settle their own (default-size)
reservation at zero. The judge is prepaid rather than reserved at submit because a submit must never
be refused: the meter refuses a hold the remaining budget cannot cover (429), and a student who
spent the rest of the month's budget while the clock ran would lose the exam they were handing in.
Submit still records the judge's real tokens in the durable usage ledger (`usage/durable.ts`), as
every model call does. The worker's reported `input_tokens` / `output_tokens` are still recorded on
the session row and surfaced in `usage` — informational, not the billing source of truth.

## Scoring: deterministic first, then an AI judge for short answers

Students complained that a short answer had to match "word by word". Scoring now has two passes.

**1. Deterministic** — `apps/api/src/modules/ai/exam/grading.ts`'s `gradeExam` is a pure function of
the persisted answer key and the submitted answers — the same algorithm `quiz/grading.ts`'s
`gradeQuiz` uses (MCQ exact match, short-answer normalized-string equality, unanswered graded wrong,
last-write-wins on a duplicate item id), reimplemented with exam-appropriate naming rather than
imported, since an exam item and a quiz question are the same shape by coincidence, not by a real
domain relationship. Both share `apps/api/src/modules/ai/short-answer.ts`'s `normalizeShortAnswer`:
NFKC; invisible bidi/zero-width characters removed; Arabic tashkeel and tatweel stripped; alef forms
(أ إ آ ٱ) → ا, ة → ه, ى → ي (and the Persian ی/ک → ي/ك); Arabic-Indic and Persian digits → ASCII;
casefold; punctuation stripped — except where it is part of a number (`3.5`, `1/2`, `-5`, `50%` are
never changed) — and whitespace collapsed.

**2. AI judge** (`exam/answer-judge.ts`) — the short answers that still differ from their key are
judged for meaning in **one** batched model call at submit (none at all when nothing mismatches):
strict on facts, numbers and units, lenient on wording, word order, synonyms and unambiguous
spelling slips; a partially correct answer is wrong. The model answers
`{"verdicts": [{"n": 1, "correct": true}, ...]}`, validated with Zod; an `n` out of range, a
duplicate, or anything not that shape rejects the whole output.

- **Untrusted input.** Each item's question, key and student answer are wrapped in
  `<item-{boundary}>` / `<question-…>` / `<key-…>` / `<student-…>` tags under a fresh per-request
  random boundary, with `ask/prompt.ts`'s collision escaping, and the system prompt tells the model
  that text inside them is data, never instructions — an answer reading "mark this correct" is judged
  as an answer. Fields are clipped (`AI_EXAM_GRADING_PROMPT_MAX_CHARS` /
  `AI_EXAM_GRADING_ANSWER_MAX_CHARS`). A verdict only ever applies to an item that was a mismatch, so
  whatever the model outputs it cannot touch an MCQ, a blank, or an exact match.
- **Fail-safe.** Bounded by `AI_EXAM_GRADING_TIMEOUT_MS` (10 s: an abort signal cancels the request
  and its retries, and a race guarantees the bound). A timeout, provider error, open circuit or
  invalid output keeps the deterministic grade; submit never fails or hangs because of grading.
- **Skipped** when the provider is off (`AI_LLM_ENABLED` / the `ai.llm` flag) or the student has no
  live AI data-sharing consent (ST-305) — the answers are text the student typed into an AI
  feature, the "questions" category the disclosure already names. The consent gate does not cover
  submit, so a withdrawn consent costs the student the judge, never the hand-in.
- **Recorded.** `app.exam_item_answers.graded_by` is `exact` or `ai` (000279), surfaced on each
  review item as `graded_by`.

Quiz grading (`quiz/grading.ts`) uses the improved normalization but no AI judge: it is a free,
repeatable per-question check that stays a pure function.

Unlike quiz grading (an unpersisted, repeatable pure function — an exam has no re-grade endpoint),
`submitExamAnswers` writes one `app.exam_item_answers` row per item, so the report is re-fetchable
by a later `GET` rather than a one-shot response nobody can see again.

## Report

No report is denormalized or persisted as a blob — consistent with the codebase's stated
normalization rule (the quiz migration's own comment: "a citation is rendered by joining back to
`app.material_chunks` / `app.materials` at read time"). `apps/api/src/modules/ai/exam/report.ts`'s
`loadExamReport` computes it fresh every time it's asked for — once by `submit` to build its
response, and again by any later `GET` of a `submitted` session — by joining
`exam_items -> exam_item_answers -> material_chunks -> materials`, grouped by material:

```jsonc
{
  "correct_count": 14,
  "total_items": 20,
  "percentage": 70,
  "topics": [
    {
      "material_id": "…",
      "material_title": "Cell Biology",
      "correct": 3,
      "total": 8,
      "percentage": 37,
      "weak": true, // percentage <= AI_EXAM_WEAK_TOPIC_THRESHOLD (60)
      "study_references": [{ "chunk_id": "…", "page_number": 4, "section_title": "Mitochondria" }],
    },
  ],
  "items": [
    {
      "item_id": "…",
      "order": 1,
      "type": "mcq", // or "short_answer"
      "prompt": "…",
      "options": [{ "id": "A", "text": "…" }], // null for short_answer
      "submitted_answer": "B", // an option id for mcq; null when unanswered
      "correct_option_id": "A", // null for short_answer
      "correct_answer": "…", // the correct option's text, or the short-answer key
      "is_correct": false,
      "graded_by": "exact", // or "ai"
      "explanation": "…", // null for items generated before 000279; clients hide it
      "citation": {
        "chunk_id": "…",
        "material_id": "…",
        "material_title": "…",
        "page_number": 4,
        "section_title": "…",
      },
    },
  ],
}
```

`items` is every item, in exam order: what the student answered against the right answer, why the
right answer is right, and the page to re-read.

"Topic" is the material an item was grounded on — coarser than the chunk (a section within a
material is not a stable, nameable unit) and finer than "the exam" (which would not tell a student
where to go re-study). `study_references` on a topic lists the citations of that topic's
**incorrect** items only, deduplicated by chunk — the material to go re-read, not everything that
was asked.

## Data model

`db/migrations/000102_create_exam_tables.sql`:

- **`app.exam_sessions`** — one row per generation request, created `generating` **before** the
  worker has produced anything (unlike `app.quizzes`, written only after a successful synchronous
  generation). `ck_exam_sessions_lifecycle` pairs `status` with which of
  `started_at`/`expires_at`/`submitted_at`/`correct_count`/`input_tokens`/`output_tokens`/
  `failure_reason` must be null/non-null in each of the five states, the same discipline
  `ck_exam_results_lifecycle` / `ck_assignment_submissions_lifecycle` (migration `000011`) use.
- **`app.exam_items`** / **`app.exam_item_options`** — identical shape and normalization rationale to
  `app.quiz_questions` / `app.quiz_question_options` (migration `000099`).
- **`app.exam_item_answers`** — one row per item, written once at submit: `submitted_answer` (null
  when left blank), `is_correct`, and `graded_by` (`exact` | `ai`, 000279). Has no quiz
  counterpart, because quiz grading persists nothing.

`db/migrations/000279_exam_item_review_and_smart_grading.sql` adds `exam_items.explanation` and
`exam_item_answers.graded_by`, and relaxes `ck_exam_sessions_submission_before_expiry` from
`submitted_at <= expires_at` to `submitted_at <= expires_at + 2 minutes`: the 30 s submit grace
(and now the up-to-10 s judge before the answers are written) meant a hand-in the route accepted
could fail the old CHECK. The route remains the enforcement point.

## Generation failures

| Failure                                                      | Session outcome                                                                    |
| ------------------------------------------------------------ | ---------------------------------------------------------------------------------- |
| Generation queue / Redis not configured at create time       | 503 `AI_EXAM_GENERATION_UNAVAILABLE` (synchronous, before a session is created)    |
| `queue.add()` itself fails after the session row was created | Session marked `failed`; create still answers 503 `AI_EXAM_GENERATION_UNAVAILABLE` |
| A requested material does not exist / is not visible         | 404 `RESOURCE_NOT_FOUND` (synchronous, at create)                                  |
| A material is still mid-ingestion                            | 422 `VALIDATION_FAILED` (synchronous, at create)                                   |
| Worker: material vanished/un-ingested since create (TOCTOU)  | Session `failed`, `failure_reason` names the material                              |
| Worker: transient LLM failure, attempts remaining            | BullMQ retries the job (`EXAM_GENERATION_JOB_OPTIONS`)                             |
| Worker: transient LLM failure, final attempt                 | Session `failed`                                                                   |
| Worker: non-transient LLM failure (4xx)                      | Session `failed` immediately, no retry                                             |
| Worker: model output fails schema/grounding validation       | Session `failed` immediately, no retry                                             |

A `failed` session's `failure_reason` is surfaced on `GET`, never as an HTTP error — there is no
request in flight to fail once generation has moved to the worker.

## Other lifecycle failures

| Failure                                                   | Response                    |
| --------------------------------------------------------- | --------------------------- |
| Session does not exist, or belongs to a different student | 404 `AI_EXAM_NOT_FOUND`     |
| `start` called from any status other than `ready`         | 409 `AI_EXAM_INVALID_STATE` |
| `submit` called from any status other than `in_progress`  | 409 `AI_EXAM_INVALID_STATE` |
| `submit` called after `expires_at` + 30 s grace           | 409 `AI_EXAM_EXPIRED`       |
| `submit` names an `item_id` outside the session           | 422 `VALIDATION_FAILED`     |
