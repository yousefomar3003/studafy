import { createRoute, OpenAPIHono } from "@hono/zod-openapi";
import { PERMISSIONS } from "@studafy/constants";

import { tenantTxRunner, withTenantTx } from "../../../db/tenant-tx";
import { buildPermanentKey, requireStorage } from "../../../lib/storage";
import { enqueueUploadScans } from "../../../lib/storage/upload-scan";
import { auditAction } from "../../../middleware/auditEmitter";
import { requireAuth } from "../../../middleware/authContext";
import { requirePermission } from "../../../middleware/authz";
import { requireChannel } from "../../../middleware/channelGuard";
import { openApiValidationHook } from "../../../openapi/hook";
import { standardResponses } from "../../../openapi/responses";
import { AUTH_CHANNELS } from "../../auth/channels";
import { getContentClass } from "../../storage/content-classes";
import { DOWNLOAD_PRESIGN_TTL_SECONDS } from "../../storage/download-service";
import { freeStoredObjects } from "../../storage/free-objects";
import { inspectStagedUpload } from "../../storage/service";
import {
  copyStagedUploads,
  discardStagedUploads,
  reserveStorage,
} from "../../storage/staged-promotion";

import { readLetterheadSource } from "./letterhead";
import {
  schoolIdentitySchema,
  schoolLetterheadSchema,
  setSchoolLogoBodySchema,
  updateSchoolIdentityBodySchema,
} from "./schemas";
import {
  SCHOOL_LOGO_CONTENT_CLASS,
  getSchoolIdentity,
  logoStatus,
  removeSchoolLogo,
  setSchoolLogo,
  updateSchoolIdentity,
} from "./service";

import type { SchoolIdentityResponse } from "./schemas";
import type { SchoolIdentityRow } from "./service";
import type { Database } from "../../../db/client";
import type { StorageService } from "../../../lib/storage";
import type { AppEnv } from "../../../middleware/requestId";
import type { StagedCopy } from "../../storage/staged-promotion";
import type { Context } from "hono";

const TAGS = ["Schools"];
const security = [{ bearerAuth: [] }];
const BASE_PATH = "/api/schools/current/identity";
const LOGO_PATH = `${BASE_PATH}/logo`;

const identityResponse = {
  200: { description: "The school's identity.", schema: schoolIdentitySchema },
};

const getIdentityRoute = createRoute({
  method: "get",
  path: BASE_PATH,
  tags: TAGS,
  operationId: "getSchoolIdentity",
  summary: "The school's name, address, phone and logo",
  description:
    "What the school shows on its documents. The logo carries a five-minute URL once its malware " +
    "scan has cleared it.",
  security,
  responses: standardResponses(identityResponse, [401, 403, 429, 500]),
});

const LETTERHEAD_PATH = "/api/schools/current/letterhead";

const getLetterheadRoute = createRoute({
  method: "get",
  path: LETTERHEAD_PATH,
  tags: TAGS,
  operationId: "getSchoolLetterhead",
  summary: "The school's letterhead: names, address, phone and logo",
  description:
    "What the school prints at the top of its documents (certificates, transcripts), for anyone in " +
    "the school, any channel. The logo URL lasts five minutes and is there only once the logo's " +
    "malware scan has cleared it.",
  security,
  responses: standardResponses(
    { 200: { description: "The school's letterhead.", schema: schoolLetterheadSchema } },
    [401, 403, 429, 500],
  ),
});

const updateIdentityRoute = createRoute({
  method: "patch",
  path: BASE_PATH,
  tags: TAGS,
  operationId: "updateSchoolIdentity",
  summary: "Change the school's name, Arabic name, address or phone",
  description:
    "Only the fields sent change; an empty string or null clears an optional one. Documents " +
    "issued before keep the name they were issued with. Audited.",
  security,
  request: {
    body: {
      required: true,
      content: { "application/json": { schema: updateSchoolIdentityBodySchema } },
    },
  },
  responses: standardResponses(identityResponse, [400, 401, 403, 429, 500]),
});

const setLogoRoute = createRoute({
  method: "put",
  path: LOGO_PATH,
  tags: TAGS,
  operationId: "setSchoolLogo",
  summary: "Set the school's logo",
  description:
    "Stage the image through POST /api/storage/uploads/request-upload with content class " +
    "`school.logo` (PNG, JPEG or WebP, up to 2 MiB), PUT it to the returned URL, then send its " +
    "key here. The stored file's type and size are checked again, it counts toward the school's " +
    "storage, and it is shown only after its malware scan. Replaces any earlier logo.",
  security,
  request: {
    body: { required: true, content: { "application/json": { schema: setSchoolLogoBodySchema } } },
  },
  responses: standardResponses(identityResponse, [400, 401, 402, 403, 404, 409, 429, 500, 503]),
});

const removeLogoRoute = createRoute({
  method: "delete",
  path: LOGO_PATH,
  tags: TAGS,
  operationId: "removeSchoolLogo",
  summary: "Remove the school's logo",
  description: "Documents go back to showing the name only. The file is deleted.",
  security,
  responses: standardResponses(identityResponse, [401, 403, 429, 500]),
});

function tenantOf(c: Context<AppEnv>) {
  const auth = requireAuth(c);
  return { schoolId: auth.schoolId, userId: auth.userId, requestId: c.get("requestId") };
}

async function toResponse(
  row: SchoolIdentityRow,
  storage: StorageService | null,
): Promise<SchoolIdentityResponse> {
  let logo: SchoolIdentityResponse["logo"] = null;
  if (row.logo_storage_key && row.logo_mime_type && row.logo_size_bytes !== null) {
    const status = logoStatus(row.logo_scan_status);
    const presigned =
      status === "ready" && storage
        ? await storage.presign(
            row.logo_storage_key,
            "GET",
            undefined,
            DOWNLOAD_PRESIGN_TTL_SECONDS,
            { inline: true },
          )
        : null;
    logo = {
      content_type: row.logo_mime_type,
      size_bytes: row.logo_size_bytes,
      status,
      url: presigned?.url ?? null,
      url_expires_at: presigned?.expiresAt.toISOString() ?? null,
    };
  }
  return {
    name: row.name,
    name_ar: row.name_ar,
    email: row.email,
    address: row.address,
    phone: row.phone,
    logo,
    updated_at: row.updated_at ? row.updated_at.toISOString() : null,
  };
}

/**
 * School identity (`/api/schools/current/identity`): the school admin's own edit of the name,
 * Arabic name, address, phone and logo the school shows on its documents. Web channel and
 * organization:manageSettings, like School settings, but its own routes and service so the
 * settings row and its PATCH stay as they are.
 */
export function schoolIdentityRoutes(
  database: Database,
  storage: StorageService | null,
): OpenAPIHono<AppEnv> {
  const routes = new OpenAPIHono<AppEnv>({ defaultHook: openApiValidationHook });

  for (const path of [BASE_PATH, LOGO_PATH]) {
    routes.use(path, requireChannel(AUTH_CHANNELS.WEB));
    routes.use(path, requirePermission(PERMISSIONS.ORGANIZATION_MANAGE_SETTINGS));
    routes.use(path, auditAction("update", "school_identity"));
  }

  // Every member of the school prints documents with it: authentication only, no permission.
  routes.openapi(getLetterheadRoute, async (c) => {
    const tenant = tenantOf(c);
    const source = await withTenantTx(database, tenant, (tx) =>
      readLetterheadSource(tx, tenant.schoolId),
    );
    const presigned =
      source.logoKey && storage
        ? await storage.presign(source.logoKey, "GET", undefined, DOWNLOAD_PRESIGN_TTL_SECONDS, {
            inline: true,
          })
        : null;
    c.header("Cache-Control", "private, no-store");
    return c.json(
      {
        name: source.name,
        name_ar: source.nameAr,
        address: source.address,
        phone: source.phone,
        logo_url: presigned?.url ?? null,
        logo_url_expires_at: presigned?.expiresAt.toISOString() ?? null,
      },
      200,
    );
  });

  routes.openapi(getIdentityRoute, async (c) => {
    const tenant = tenantOf(c);
    const row = await withTenantTx(database, tenant, (tx) =>
      getSchoolIdentity(tx, tenant.schoolId),
    );
    c.header("Cache-Control", "no-store");
    return c.json(await toResponse(row, storage), 200);
  });

  routes.openapi(updateIdentityRoute, async (c) => {
    const tenant = tenantOf(c);
    const body = c.req.valid("json");
    const row = await withTenantTx(database, tenant, (tx) =>
      updateSchoolIdentity(tx, tenant.schoolId, body),
    );
    c.header("Cache-Control", "no-store");
    return c.json(await toResponse(row, storage), 200);
  });

  routes.openapi(setLogoRoute, async (c) => {
    const tenant = tenantOf(c);
    const { upload_key } = c.req.valid("json");
    const store = requireStorage(storage);
    const runTx = tenantTxRunner(database, tenant);

    // reserve -> copy -> write (../../storage/staged-promotion.ts): no transaction is open across
    // the storage calls. The staged object must be this school's, and its stored type and size must
    // fit the class, whatever the request claimed.
    const upload = await inspectStagedUpload(
      store,
      tenant.schoolId,
      getContentClass(SCHOOL_LOGO_CONTENT_CLASS),
      { storageKey: upload_key },
    );
    const copy: StagedCopy = {
      tempKey: upload_key,
      permanentKey: buildPermanentKey(
        tenant.schoolId,
        upload.parsed.objectId,
        upload.parsed.filename,
      ),
      sizeBytes: upload.sizeBytes,
      ...(upload.etag ? { etag: upload.etag } : {}),
    };
    await runTx((tx) => reserveStorage(tx, copy.sizeBytes));
    await copyStagedUploads(store, runTx, [copy]);

    const { previousKey, row } = await runTx(async (tx) => {
      const result = await setSchoolLogo(tx, tenant.schoolId, {
        storageKey: copy.permanentKey,
        mimeType: upload.contentType,
        sizeBytes: copy.sizeBytes,
      });
      return { ...result, row: await getSchoolIdentity(tx, tenant.schoolId) };
    });
    await discardStagedUploads(store, [copy]);
    // Shown only once the scan has cleared it (F-14).
    await enqueueUploadScans(c, [
      { target: "school_logo", schoolId: tenant.schoolId, storageKey: copy.permanentKey },
    ]);
    await freeStoredObjects(store, runTx, tenant.schoolId, [previousKey]);

    c.header("Cache-Control", "no-store");
    return c.json(await toResponse(row, storage), 200);
  });

  routes.openapi(removeLogoRoute, async (c) => {
    const tenant = tenantOf(c);
    const runTx = tenantTxRunner(database, tenant);
    const { removedKey, row } = await runTx(async (tx) => {
      const result = await removeSchoolLogo(tx, tenant.schoolId);
      return { ...result, row: await getSchoolIdentity(tx, tenant.schoolId) };
    });
    await freeStoredObjects(storage, runTx, tenant.schoolId, [removedKey]);
    c.header("Cache-Control", "no-store");
    return c.json(await toResponse(row, storage), 200);
  });

  return routes;
}
