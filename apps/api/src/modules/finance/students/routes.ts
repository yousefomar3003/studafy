import { createRoute, OpenAPIHono, z } from "@hono/zod-openapi";
import { ERROR_CODES, PERMISSIONS } from "@studafy/constants";
import { dateSchema, uuidSchema } from "@studafy/shared-schemas";

import { CodedHttpException } from "../../../coded-http-exception";
import { requireAuth } from "../../../middleware/authContext";
import { requirePermission } from "../../../middleware/authz";
import { openApiValidationHook } from "../../../openapi/hook";
import { standardResponses } from "../../../openapi/responses";

import { listStudentAccounts, studentAccountOptions } from "./accounts";
import { getStudentIdentity, searchStudentIdentities, withStudentIdentityTx } from "./service";

import type { Database } from "../../../db/client";
import type { AppEnv } from "../../../middleware/requestId";

const studentSearchQuerySchema = z
  .object({
    search: z.string().trim().max(100).default("").openapi({
      description: "Part of a name. Empty lists every current student, alphabetically.",
    }),
    limit: z.coerce.number().int().min(1).max(200).default(50),
  })
  .openapi("FinanceStudentSearchQuery");

const studentIdentityListSchema = z
  .object({
    students: z.array(z.object({ id: uuidSchema, name: z.string(), admission_number: z.string() })),
  })
  .openapi("FinanceStudentList");

const searchStudentsRoute = createRoute({
  method: "get",
  path: "/api/finance/students",
  tags: ["Finance"],
  operationId: "searchFinanceStudents",
  summary: "List students to pick for billing, awards, or reports",
  description:
    "The school's current students by name, filtered by `search` when given. Identity only (id, " +
    "name, admission number), so finance staff, who cannot read student records, can pick one. " +
    "Withdrawn students are excluded.",
  security: [{ bearerAuth: [] }],
  request: { query: studentSearchQuerySchema },
  responses: standardResponses(
    { 200: { description: "Matching students.", schema: studentIdentityListSchema } },
    [400, 401, 403, 500],
  ),
});

const studentIdParamSchema = z
  .object({
    studentId: uuidSchema.openapi({ param: { name: "studentId", in: "path" } }),
  })
  .openapi("FinanceStudentIdParam");

const studentGuardianSchema = z
  .object({
    user_id: uuidSchema,
    name: z.string(),
    email: z.string().nullable().openapi({
      description: "Null for a parent who signs in with a Studafy ID and has no email.",
    }),
    phone: z.string().nullable().openapi({
      description: "The contact phone the school recorded (app.users.phone), as typed.",
    }),
    is_primary: z.boolean().openapi({ description: "The family's primary contact." }),
  })
  .openapi("FinanceStudentGuardian");

const studentIdentitySchema = z
  .object({
    id: uuidSchema,
    name: z.string(),
    admission_number: z.string(),
    status: z.string().openapi({ description: "Enrolment status, e.g. 'enrolled', 'withdrawn'." }),
    family_id: uuidSchema.nullable().openapi({ description: "Null when no guardian is linked." }),
    family_name: z.string().nullable(),
    guardians: z.array(studentGuardianSchema).openapi({
      description: "The parents linked to the student, the family's primary contact first.",
    }),
  })
  .openapi("FinanceStudentIdentity");

const STUDENT_STATUSES = [
  "applicant",
  "enrolled",
  "suspended",
  "graduated",
  "withdrawn",
  "archived",
] as const;

const studentAccountQuerySchema = z
  .object({
    search: z
      .string()
      .trim()
      .max(120)
      .optional()
      .openapi({
        description:
          "Matches the student's name (English or Arabic) or admission number, or a guardian's " +
          "name or phone (digits only are compared, so spaces, dashes and a leading + do not matter).",
      }),
    grade_level_id: uuidSchema.optional().openapi({
      description: "Only students placed in this grade this academic year.",
    }),
    section_id: uuidSchema.optional().openapi({
      description: "Only students placed in this section this academic year.",
    }),
    balance: z.enum(["outstanding", "overdue"]).optional().openapi({
      description: "Only students who owe money (`outstanding`) or owe it past due (`overdue`).",
    }),
    year_scope: z
      .enum(["previous_years", "current_year"])
      .optional()
      .openapi({
        description:
          "Count only invoices carried over from earlier academic years (opening balances " +
          "included), or only this year's, for `balance` and the sort.",
      }),
    status: z.enum(STUDENT_STATUSES).optional().openapi({
      description: "Only students with this enrolment status. Omitted, every student.",
    }),
    sort: z.enum(["name", "outstanding"]).default("name").openapi({
      description: "`outstanding` puts the largest balance first.",
    }),
    limit: z.coerce.number().int().min(1).max(500).default(25),
    offset: z.coerce.number().int().min(0).default(0),
  })
  .openapi("FinanceStudentAccountQuery");

const studentAccountBalanceSchema = z
  .object({
    currency: z.string(),
    currency_minor_unit: z.number().int(),
    outstanding: z.string(),
    outstanding_minor: z.number().int(),
    overdue: z.string(),
    overdue_minor: z.number().int(),
    previous_years_outstanding: z.string().openapi({
      description: "The part of `outstanding` carried over from earlier academic years.",
    }),
    previous_years_outstanding_minor: z.number().int(),
  })
  .openapi("FinanceStudentAccountBalance", {
    description:
      "One currency's totals across the student's issued invoices (drafts and cancelled " +
      "excluded). `overdue` is the outstanding amount past its due date.",
  });

const studentAccountSchema = z
  .object({
    id: uuidSchema,
    name: z.string(),
    admission_number: z.string(),
    status: z.string().openapi({ description: "Enrolment status, e.g. 'enrolled', 'withdrawn'." }),
    grade_level_id: uuidSchema.nullable(),
    grade_level_name: z.string().nullable().openapi({
      description: "The grade of the student's section this academic year; null when not placed.",
    }),
    section_id: uuidSchema.nullable(),
    section_name: z.string().nullable(),
    family_id: uuidSchema.nullable().openapi({ description: "Null when no guardian is linked." }),
    family_name: z.string().nullable(),
    guardians: z.array(studentGuardianSchema),
    balances: z.array(studentAccountBalanceSchema),
    last_payment_date: dateSchema.nullable(),
  })
  .openapi("FinanceStudentAccount");

const studentAccountListSchema = z
  .object({ students: z.array(studentAccountSchema), total: z.number().int() })
  .openapi("FinanceStudentAccountList");

const studentAccountOptionsSchema = z
  .object({
    // Named, so generated clients (apps/mobile's Dart client) get their own classes rather than
    // inline ones that collide with the existing AcademicYear, GradeLevel and Section models.
    academic_year: z
      .object({ id: uuidSchema, name: z.string() })
      .openapi("FinanceStudentAccountYear")
      .nullable()
      .openapi({ description: "The year class placements are read for; null when none exists." }),
    grade_levels: z.array(
      z
        .object({
          id: uuidSchema,
          name: z.string(),
          sections: z.array(
            z.object({ id: uuidSchema, name: z.string() }).openapi("FinanceStudentAccountSection"),
          ),
        })
        .openapi("FinanceStudentAccountGrade"),
    ),
  })
  .openapi("FinanceStudentAccountOptions");

const listStudentAccountsRoute = createRoute({
  method: "get",
  path: "/api/finance/student-accounts",
  tags: ["Finance"],
  operationId: "listFinanceStudentAccounts",
  summary: "List students with their class, family, guardians and balance",
  description:
    "Every student of the school with their grade and section this academic year, their family, " +
    "the guardians linked to them (with phones) and per-currency outstanding and overdue amounts " +
    "across their issued invoices. Identity and contact columns only, so finance staff, who cannot " +
    "read student records, can see who owes what.",
  security: [{ bearerAuth: [] }],
  request: { query: studentAccountQuerySchema },
  responses: standardResponses(
    { 200: { description: "One page of students.", schema: studentAccountListSchema } },
    [400, 401, 403, 500],
  ),
});

const studentAccountOptionsRoute = createRoute({
  method: "get",
  path: "/api/finance/student-accounts/options",
  tags: ["Finance"],
  operationId: "getFinanceStudentAccountOptions",
  summary: "The grades and sections the students list filters by",
  description: "The current academic year and its grades with their sections.",
  security: [{ bearerAuth: [] }],
  responses: standardResponses(
    { 200: { description: "The filter options.", schema: studentAccountOptionsSchema } },
    [401, 403, 500],
  ),
});

const getStudentRoute = createRoute({
  method: "get",
  path: "/api/finance/students/{studentId}",
  tags: ["Finance"],
  operationId: "getFinanceStudent",
  summary: "One student's identity and family, for their finance account page",
  description:
    "Identity only (name, admission number, enrolment status) and the family finance bills, so " +
    "finance staff, who cannot read student records, can open one student's account. Includes " +
    "withdrawn students, whose balance may still be owed.",
  security: [{ bearerAuth: [] }],
  request: { params: studentIdParamSchema },
  responses: standardResponses(
    { 200: { description: "The student.", schema: studentIdentitySchema } },
    [401, 403, 404, 500],
  ),
});

export function financeStudentRoutes(database: Database): OpenAPIHono<AppEnv> {
  const routes = new OpenAPIHono<AppEnv>({ defaultHook: openApiValidationHook });

  routes.use("/api/finance/students", requirePermission(PERMISSIONS.BILLING_READ));
  routes.use("/api/finance/students/:studentId", requirePermission(PERMISSIONS.BILLING_READ));
  routes.use("/api/finance/student-accounts", requirePermission(PERMISSIONS.BILLING_READ));
  routes.use("/api/finance/student-accounts/*", requirePermission(PERMISSIONS.BILLING_READ));

  routes.openapi(listStudentAccountsRoute, async (c) => {
    const { schoolId } = requireAuth(c);
    const query = c.req.valid("query");
    const page = await withStudentIdentityTx(database, schoolId, (tx) =>
      listStudentAccounts(tx, schoolId, query),
    );
    return c.json(page, 200);
  });

  routes.openapi(studentAccountOptionsRoute, async (c) => {
    const { schoolId } = requireAuth(c);
    const options = await withStudentIdentityTx(database, schoolId, (tx) =>
      studentAccountOptions(tx, schoolId),
    );
    return c.json(options, 200);
  });

  routes.openapi(searchStudentsRoute, async (c) => {
    const { schoolId } = requireAuth(c);
    const { search, limit } = c.req.valid("query");
    const students = await withStudentIdentityTx(database, schoolId, (tx) =>
      searchStudentIdentities(tx, schoolId, search, limit),
    );
    return c.json({ students }, 200);
  });

  routes.openapi(getStudentRoute, async (c) => {
    const { schoolId } = requireAuth(c);
    const { studentId } = c.req.valid("param");
    const student = await withStudentIdentityTx(database, schoolId, (tx) =>
      getStudentIdentity(tx, schoolId, studentId),
    );
    if (!student) {
      throw new CodedHttpException(404, ERROR_CODES.RESOURCE_NOT_FOUND, "Student not found");
    }
    return c.json(student, 200);
  });

  return routes;
}
