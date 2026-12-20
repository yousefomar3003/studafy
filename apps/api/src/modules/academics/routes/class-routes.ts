import { createRoute, OpenAPIHono } from "@hono/zod-openapi";
import { PERMISSIONS } from "@studafy/constants";
import { HTTPException } from "hono/http-exception";

import { withTenantTx } from "../../../db/tenant-tx";
import { auditAction } from "../../../middleware/auditEmitter";
import { requireAuth } from "../../../middleware/authContext";
import { requirePermission } from "../../../middleware/authz";
import { onlyMethods } from "../../../middleware/only-methods";
import { openApiValidationHook } from "../../../openapi/hook";
import { requestIdHeaders, standardResponses } from "../../../openapi/responses";
import { copyClassesFromTerm, generateClassesFromAssignments } from "../class-generation-service";
import { createClass, deleteClass, getClass, listClasses, updateClass } from "../class-service";
import {
  classIdParamSchema,
  classListSchema,
  classQuerySchema,
  classSchema,
  copyClassesFromTermBodySchema,
  copyClassesFromTermResultSchema,
  createClassBodySchema,
  generateClassesBodySchema,
  generateClassesResultSchema,
  updateClassBodySchema,
} from "../schemas";

import type { Database } from "../../../db/client";
import type { AppEnv } from "../../../middleware/requestId";
import type { Context } from "hono";

// ---------------------------------------------------------------------------
// Route definitions
// ---------------------------------------------------------------------------

const listClassesRoute = createRoute({
  // QA-086: an explicit gate, not RLS alone: roles that read this keep it, a GUEST or PARENT session
  // does not reach the query.
  middleware: [requirePermission(PERMISSIONS.COURSE_READ)] as const,
  method: "get",
  path: "/api/academics/classes",
  tags: ["Academics"],
  operationId: "listClasses",
  summary: "List classes",
  description: "Paginated list of classes for the authenticated school, ordered by code ascending.",
  security: [{ bearerAuth: [] }],
  request: { query: classQuerySchema },
  responses: standardResponses(
    {
      200: {
        description: "Paginated list of classes.",
        schema: classListSchema,
      },
    },
    [401, 403, 500],
  ),
});

const createClassRoute = createRoute({
  method: "post",
  path: "/api/academics/classes",
  tags: ["Academics"],
  operationId: "createClass",
  summary: "Create a class",
  description: "Creates a new class (a scheduled delivery of a course).",
  security: [{ bearerAuth: [] }],
  request: {
    body: {
      required: true,
      content: { "application/json": { schema: createClassBodySchema } },
    },
  },
  responses: standardResponses(
    {
      201: {
        description: "The created class.",
        schema: classSchema,
      },
    },
    [400, 401, 403, 404, 409, 500],
  ),
});

const getClassRoute = createRoute({
  method: "get",
  path: "/api/academics/classes/{classId}",
  tags: ["Academics"],
  operationId: "getClass",
  summary: "Get a class",
  description: "Returns a single class by ID.",
  security: [{ bearerAuth: [] }],
  request: { params: classIdParamSchema },
  responses: standardResponses(
    {
      200: {
        description: "The class.",
        schema: classSchema,
      },
    },
    [401, 403, 404, 500],
  ),
});

const updateClassRoute = createRoute({
  method: "patch",
  path: "/api/academics/classes/{classId}",
  tags: ["Academics"],
  operationId: "updateClass",
  summary: "Update a class",
  description: "Partially updates a class.",
  security: [{ bearerAuth: [] }],
  request: {
    params: classIdParamSchema,
    body: {
      required: true,
      content: { "application/json": { schema: updateClassBodySchema } },
    },
  },
  responses: standardResponses(
    {
      200: {
        description: "The updated class.",
        schema: classSchema,
      },
    },
    [400, 401, 403, 404, 409, 500],
  ),
});

const deleteClassRoute = createRoute({
  method: "delete",
  path: "/api/academics/classes/{classId}",
  tags: ["Academics"],
  operationId: "deleteClass",
  summary: "Delete a class",
  description:
    "Deletes a class. If the class has enrollments it is cancelled instead. " +
    "Unreferenced classes are hard-deleted.",
  security: [{ bearerAuth: [] }],
  request: { params: classIdParamSchema },
  responses: {
    204: { description: "Class deleted or cancelled.", headers: requestIdHeaders },
    ...standardResponses({}, [401, 403, 404, 500]),
  },
});

const generateClassesRoute = createRoute({
  method: "post",
  path: "/api/academics/classes/generate",
  tags: ["Academics"],
  operationId: "generateClasses",
  summary: "Create a term's classes from teacher assignments",
  description:
    "For every subject each section of the term's year takes (grade subjects with the section's " +
    "overrides, minus exclusions), creates a planned class taught to the section on the subject's " +
    "course, led by the teacher assigned to that section and subject, and enrolls the section's " +
    "students. A subject with no course gets one (code = subject code). Section subjects that " +
    "already have a planned or active class in the term are left alone, and ones with no teacher " +
    "are reported, so running it again creates nothing twice. One transaction. With dry_run, " +
    "reports the same lists and writes nothing.",
  security: [{ bearerAuth: [] }],
  request: {
    body: {
      required: true,
      content: { "application/json": { schema: generateClassesBodySchema } },
    },
  },
  responses: standardResponses(
    {
      200: {
        description: "What was created (or, for a dry run, what would be).",
        schema: generateClassesResultSchema,
      },
    },
    [400, 401, 403, 404, 500],
  ),
});

const copyClassesFromTermRoute = createRoute({
  method: "post",
  path: "/api/academics/classes/copy-from-term",
  tags: ["Academics"],
  operationId: "copyClassesFromTerm",
  summary: "Copy another term's classes into a term",
  description:
    "Copies the source term's planned, active and completed classes into the target term as " +
    "planned classes with the same course, section, lead teacher, room and capacity, and enrolls " +
    "each section's students. Between years, sections are matched by grade and name. Classes the " +
    "target term already has (same section and subject), classes whose section has no match and " +
    "classes whose teacher has left are skipped and reported. One transaction. With dry_run, " +
    "reports the same lists and writes nothing.",
  security: [{ bearerAuth: [] }],
  request: {
    body: {
      required: true,
      content: { "application/json": { schema: copyClassesFromTermBodySchema } },
    },
  },
  responses: standardResponses(
    {
      200: {
        description: "What was copied (or, for a dry run, what would be).",
        schema: copyClassesFromTermResultSchema,
      },
    },
    [400, 401, 403, 404, 500],
  ),
});

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function tenantFrom(c: Context<AppEnv>): {
  schoolId: string;
  userId: string;
  requestId?: string;
} {
  const auth = requireAuth(c);
  return { schoolId: auth.schoolId, userId: auth.userId, requestId: c.get("requestId") };
}

// ---------------------------------------------------------------------------
// Route factory
// ---------------------------------------------------------------------------

export function classRoutes(database: Database): OpenAPIHono<AppEnv> {
  const routes = new OpenAPIHono<AppEnv>({ defaultHook: openApiValidationHook });

  // Audit declarations
  // Writes need timetable:manage (ORG_ADMIN, PRINCIPAL): classes are the timetable's building
  // blocks. Reads stay open to school members, scoped by RLS.
  const manage = requirePermission(PERMISSIONS.TIMETABLE_MANAGE);
  routes.use("/api/academics/classes", onlyMethods(["POST"], manage));
  routes.use("/api/academics/classes/:classId", onlyMethods(["PATCH", "DELETE"], manage));
  // Bulk set-up for a term: the same gate as adding one class. Registered after the `:classId`
  // pattern (which also matches these literal paths), so their audit intent is the last one set.
  routes.use("/api/academics/classes/generate", onlyMethods(["POST"], manage));
  routes.use("/api/academics/classes/copy-from-term", onlyMethods(["POST"], manage));

  routes.use("/api/academics/classes", auditAction("insert", "classes"));
  routes.use("/api/academics/classes/:classId", auditAction("update", "classes"));
  routes.use("/api/academics/classes/generate", auditAction("insert", "classes"));
  routes.use("/api/academics/classes/copy-from-term", auditAction("insert", "classes"));

  routes.openapi(listClassesRoute, async (c) => {
    const auth = requireAuth(c);
    const query = c.req.valid("query");

    const { rows, total } = await withTenantTx(database, tenantFrom(c), (tx) =>
      listClasses(tx, auth.schoolId, query),
    );

    return c.json({ classes: rows, total }, 200);
  });

  routes.openapi(createClassRoute, async (c) => {
    const auth = requireAuth(c);
    const body = c.req.valid("json");

    const row = await withTenantTx(database, tenantFrom(c), (tx) =>
      createClass(tx, auth.schoolId, body),
    );

    return c.json(row, 201);
  });

  routes.openapi(generateClassesRoute, async (c) => {
    const body = c.req.valid("json");
    const result = await generateClassesFromAssignments(database, tenantFrom(c), {
      termId: body.term_id,
      dryRun: body.dry_run,
      locale: body.locale,
    });
    return c.json(result, 200);
  });

  routes.openapi(copyClassesFromTermRoute, async (c) => {
    const body = c.req.valid("json");
    const result = await copyClassesFromTerm(database, tenantFrom(c), {
      sourceTermId: body.source_term_id,
      targetTermId: body.target_term_id,
      dryRun: body.dry_run,
      locale: body.locale,
    });
    return c.json(result, 200);
  });

  routes.openapi(getClassRoute, async (c) => {
    const auth = requireAuth(c);
    const { classId } = c.req.valid("param");

    const row = await withTenantTx(database, tenantFrom(c), (tx) =>
      getClass(tx, auth.schoolId, classId),
    );

    if (!row) {
      throw new HTTPException(404, { message: "Class not found" });
    }

    return c.json(row, 200);
  });

  routes.openapi(updateClassRoute, async (c) => {
    const auth = requireAuth(c);
    const { classId } = c.req.valid("param");
    const body = c.req.valid("json");

    const row = await withTenantTx(database, tenantFrom(c), (tx) =>
      updateClass(tx, auth.schoolId, classId, body),
    );

    return c.json(row, 200);
  });

  routes.openapi(deleteClassRoute, async (c) => {
    const auth = requireAuth(c);
    const { classId } = c.req.valid("param");

    await withTenantTx(database, tenantFrom(c), (tx) => deleteClass(tx, auth.schoolId, classId));

    return c.body(null, 204);
  });

  return routes;
}
