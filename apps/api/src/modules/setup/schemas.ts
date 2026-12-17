import { z } from "@hono/zod-openapi";
import { SETUP_ROLES } from "@studafy/setup-guide";

// Inline z.enum(...) throughout, never a named (.openapi("...")) enum: a named enum became a
// wrapper type in the generated Dart client.

const localizedTextSchema = z
  .object({ en: z.string(), ar: z.string() })
  .openapi("SetupLocalizedText");

const setupStepCountsSchema = z
  .object({
    done: z.number().int().nonnegative(),
    total: z.number().int().nonnegative(),
  })
  .openapi("SetupStepCounts");

export const setupStepProgressSchema = z
  .object({
    id: z.string().openapi({
      description: "Stable step id (@studafy/setup-guide SETUP_STEPS).",
      example: "academic_year",
    }),
    order: z.number().int().positive().openapi({ description: "1-based position in the list." }),
    path: z.string().openapi({
      description: "The web portal page that does the step.",
      example: "/portal/principal/years",
    }),
    skippable: z.boolean(),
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
    counts: setupStepCountsSchema.nullable().openapi({
      description:
        "How far along a step measured over people is: for students_parents, enrolled students " +
        "with a parent linked (done) out of all enrolled students (total). Null for other steps.",
    }),
  })
  .openapi("SetupStepProgress");

export const setupSectionSchema = z
  .object({
    role: z.enum(SETUP_ROLES),
    done: z.number().int().nonnegative(),
    skipped: z.number().int().nonnegative(),
    total: z.number().int().nonnegative().openapi({
      description: "Steps on the list. Progress is (done + skipped) / total.",
    }),
    complete: z.boolean().openapi({ description: "Every step is done or skipped." }),
    next_step_id: z
      .string()
      .nullable()
      .openapi({
        description:
          "The first step still to do that waits on no other step; null when the list is " +
          "complete or every step left waits on another role's step.",
      }),
    steps: z.array(setupStepProgressSchema),
  })
  .openapi("SetupSection");

export const setupProgressSchema = z
  .object({
    sections: z.array(setupSectionSchema).openapi({
      description:
        "One checklist per setup role the caller holds (ORG_ADMIN, PRINCIPAL, FINANCE, in that " +
        "order). Steps that do not apply to the school are left out.",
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

export const skipSetupStepBodySchema = z
  .object({
    skipped: z.boolean().openapi({ description: "true: not needed. false: back on the list." }),
  })
  .openapi("SkipSetupStepBody");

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
