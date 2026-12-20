import { z } from "@hono/zod-openapi";
import { SETUP_ROLES } from "@studafy/setup-guide";

// Inline z.enum(...) throughout, never a named (.openapi("...")) enum: a named enum became a
// wrapper type in the generated Dart client.

const localizedTextSchema = z
  .object({ en: z.string(), ar: z.string() })
  .openapi("SetupLocalizedText");

/**
 * The same text, or null. Inline, not the named schema: a nullable reference comes out of the
 * generated client as the text type intersected with an empty object, which nothing can satisfy.
 */
const optionalTextSchema = () => z.object({ en: z.string(), ar: z.string() }).nullable();

/** The keys of app.school_setup_step_counts() rows, and the step each belongs to. */
export const SETUP_COUNT_KEYS = ["students_parents", "students_placed", "classes"] as const;

const setupStepCountSchema = z
  .object({
    key: z.enum(SETUP_COUNT_KEYS).openapi({
      description:
        "students_parents: enrolled students with a parent linked. students_placed: enrolled " +
        "students placed in a section of the active year. classes: the subjects the year's " +
        "sections take that have a class this term.",
    }),
    done: z.number().int().nonnegative(),
    total: z.number().int().nonnegative(),
  })
  .openapi("SetupStepCount");

const phaseIdSchema = z.number().int().min(1).max(5);

export const setupStepProgressSchema = z
  .object({
    id: z.string().openapi({
      description: "Stable step id (@studafy/setup-guide SETUP_STEPS).",
      example: "academic_year",
    }),
    order: z.number().int().positive().openapi({
      description: "1-based position in the role's list (phase, then group, then step).",
    }),
    group_id: z.string().openapi({
      description: "The group the step sits in (the section's `groups`).",
      example: "admin_basics",
    }),
    phase: phaseIdSchema.openapi({ description: "The group's phase, 1-5." }),
    extra: z.boolean().openapi({
      description:
        "An optional step: never counted in done/skipped/total, never the next step, never emailed.",
    }),
    path: z.string().openapi({
      description: "The web portal page that does the step.",
      example: "/portal/principal/years",
    }),
    skippable: z.boolean(),
    skip_label: optionalTextSchema().openapi({
      description:
        "What the skip button says when it is not plain 'not needed' (the invitation steps: " +
        "I'll do the principal's part myself). Null: the usual wording.",
    }),
    status: z.enum(["done", "skipped", "todo"]).openapi({
      description:
        "done: the school's data shows it done. skipped: a skippable step marked not needed (and " +
        "not done). todo: neither.",
    }),
    title: localizedTextSchema,
    why: localizedTextSchema,
    waiting_on: z
      .array(
        z.object({
          id: z.string(),
          role: z.enum(SETUP_ROLES).openapi({ description: "Whose checklist the step is on." }),
          path: z.string().openapi({ description: "The web portal page that does the step." }),
          title: localizedTextSchema,
        }),
      )
      .openapi({
        description:
          "The steps this one needs first that are still to do, on any role's checklist. Empty " +
          "unless the step is todo and waits on something; the section's next step never waits.",
      }),
    counts: z.array(setupStepCountSchema).openapi({
      description:
        "How far along a step measured over people or subjects is. students_parents has " +
        "students_parents (linked, done at 80%) and students_placed (done at 95%); classes has " +
        "classes (done at 90%). Empty for other steps.",
    }),
  })
  .openapi("SetupStepProgress");

export const setupGroupSchema = z
  .object({
    id: z.string().openapi({ example: "principal_secondary" }),
    phase: phaseIdSchema,
    title: localizedTextSchema,
    extra: z.boolean().openapi({
      description: "Optional steps, shown folded: the counts are 0 and complete is true.",
    }),
    done: z.number().int().nonnegative(),
    skipped: z.number().int().nonnegative(),
    total: z.number().int().nonnegative(),
    complete: z.boolean(),
    step_ids: z.array(z.string()).openapi({
      description: "The group's steps, in order (each is in the section's `steps`).",
    }),
    shortcut: z
      .object({
        path: z.string(),
        label: localizedTextSchema,
        after_step_id: z.string().openapi({ description: "Show the shortcut after this step." }),
      })
      .nullable()
      .openapi({
        description: "A page that does several of the group's steps at once (quick school setup).",
      }),
    group_skip_label: optionalTextSchema().openapi({
      description:
        "The group's one-click 'none of this applies' button (POST /api/setup/groups/{groupId}/skip). " +
        "Null: the group has none.",
    }),
  })
  .openapi("SetupGroup");

const setupRoleCountsSchema = z
  .object({
    role: z.enum(SETUP_ROLES),
    done: z.number().int().nonnegative(),
    skipped: z.number().int().nonnegative(),
    total: z.number().int().nonnegative(),
    complete: z.boolean(),
  })
  .openapi("SetupRoleCounts");

export const setupPhaseSchema = z
  .object({
    id: phaseIdSchema,
    title: localizedTextSchema,
    summary: localizedTextSchema,
    complete: z
      .boolean()
      .openapi({ description: "Every role's counted steps in it are finished." }),
    roles: z.array(setupRoleCountsSchema).openapi({
      description:
        "All three roles (ORG_ADMIN, PRINCIPAL, FINANCE), whoever asks: where the school stands. " +
        "A role with nothing in the phase has total 0.",
    }),
  })
  .openapi("SetupPhase");

export const setupSectionSchema = z
  .object({
    role: z.enum(SETUP_ROLES),
    covered_by: z
      .enum(SETUP_ROLES)
      .nullable()
      .openapi({
        description:
          "ORG_ADMIN when the school admin does this role's part (they chose 'I'll do it myself' " +
          "on its invitation step); null for a role the caller holds.",
      }),
    done: z.number().int().nonnegative(),
    skipped: z.number().int().nonnegative(),
    total: z.number().int().nonnegative().openapi({
      description: "Counted steps (not extras). Progress is (done + skipped) / total.",
    }),
    complete: z.boolean().openapi({ description: "Every counted step is done or skipped." }),
    next_step_id: z
      .string()
      .nullable()
      .openapi({
        description:
          "The first counted step still to do that waits on no other step; null when the list " +
          "is complete or every step left waits on another role's step.",
      }),
    groups: z.array(setupGroupSchema).openapi({
      description: "The role's groups in order; a group with no applicable step is left out.",
    }),
    steps: z.array(setupStepProgressSchema).openapi({
      description: "Every step of the role's list in order, extras included.",
    }),
  })
  .openapi("SetupSection");

export const setupProgressSchema = z
  .object({
    sections: z.array(setupSectionSchema).openapi({
      description:
        "One checklist per setup role on the caller's guide (ORG_ADMIN, PRINCIPAL, FINANCE, in " +
        "that order): the roles they hold, plus the ones a school admin covers. Steps that do not " +
        "apply to the school are left out.",
    }),
    phases: z.array(setupPhaseSchema).openapi({
      description: "The five phases, each with all three roles' progress (the team strip).",
    }),
    current_phase: phaseIdSchema.nullable().openapi({
      description:
        "The lowest phase with a counted step still to do on any role's list; null when every " +
        "list is finished.",
    }),
    next_step_id: z.string().nullable().openapi({
      description:
        "The caller's next step across their sections: lowest phase first, then role order.",
    }),
    finance_ready: z.boolean().openapi({
      description:
        "The school's finance books (its ERPNext site) are ready. While false, the finance pages " +
        "cannot save yet.",
    }),
    reminders_enabled: z.boolean().openapi({
      description: "The school sends setup reminder emails (school admin's switch).",
    }),
    my_reminders_enabled: z.boolean().openapi({
      description: "The caller has not turned their own setup reminder emails off.",
    }),
  })
  .openapi("SetupProgress");

export const setupStepParamsSchema = z.object({
  stepId: z
    .string()
    .regex(/^[a-z][a-z0-9_]{0,63}$/)
    .openapi({ param: { name: "stepId", in: "path" }, example: "coordinators" }),
});

export const setupGroupParamsSchema = z.object({
  groupId: z
    .string()
    .regex(/^[a-z][a-z0-9_]{0,63}$/)
    .openapi({ param: { name: "groupId", in: "path" }, example: "principal_secondary" }),
});

export const skipSetupStepBodySchema = z
  .object({
    skipped: z.boolean().openapi({ description: "true: not needed. false: back on the list." }),
  })
  .openapi("SkipSetupStepBody");

export const skipSetupGroupBodySchema = z
  .object({
    skipped: z.boolean().default(true).openapi({
      description: "true (default): every skippable step not needed. false: all back on the list.",
    }),
  })
  .openapi("SkipSetupGroupBody");

export const setupRemindersBodySchema = z
  .object({ enabled: z.boolean() })
  .openapi("SetupRemindersBody");

export const unsubscribeSetupRemindersBodySchema = z
  .object({
    token: z
      .string()
      .regex(/^[0-9a-f]{64}$/)
      .openapi({ description: "The token from the reminder email's unsubscribe link." }),
  })
  .openapi("UnsubscribeSetupRemindersBody");

export type SetupProgressResponse = z.infer<typeof setupProgressSchema>;
