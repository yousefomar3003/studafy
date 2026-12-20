import { z } from "@hono/zod-openapi";

/**
 * School identity (000308): the name, Arabic name, address, phone and logo a school shows on its
 * documents. The contact email is the school's registration email (app.schools.email); it is
 * returned for reference but changed only by Studafy support, since it is unique across schools
 * and was verified at sign-up.
 */

/** Digits with an optional leading +, and spaces, dashes or brackets between them. */
export const SCHOOL_PHONE_PATTERN = /^\+?[0-9][0-9 ()-]{3,30}[0-9]$/;

export const updateSchoolIdentityBodySchema = z
  .object({
    name: z.string().trim().min(1).max(200).optional().openapi({
      description: "The school's name as printed on documents (English or its usual name).",
      example: "Al Noor International School",
    }),
    name_ar: z.string().trim().max(200).nullable().optional().openapi({
      description: "The school's Arabic name. Empty or null clears it.",
      example: "مدرسة النور الدولية",
    }),
    address: z.string().trim().max(500).nullable().optional().openapi({
      description: "Postal address as it should be printed. Empty or null clears it.",
      example: "Wasfi Al-Tal St. 15, Khalda, Amman",
    }),
    phone: z
      .string()
      .trim()
      .max(32)
      .refine((value) => value === "" || SCHOOL_PHONE_PATTERN.test(value), {
        message: "Use digits, with an optional leading + and spaces, dashes or brackets.",
      })
      .nullable()
      .optional()
      .openapi({
        description: "The school's public phone number. Empty or null clears it.",
        example: "+962 6 555 0100",
      }),
  })
  .strict()
  .refine((body) => Object.keys(body).length > 0, { message: "Send at least one field." })
  .openapi("UpdateSchoolIdentity");

export const setSchoolLogoBodySchema = z
  .object({
    upload_key: z
      .string()
      .min(1)
      .max(1024)
      .openapi({
        description:
          "The temp/ key returned by POST /api/storage/uploads/request-upload (content class " +
          "`school.logo`: PNG, JPEG or WebP up to 2 MiB) after the file was PUT to its URL.",
      }),
  })
  .strict()
  .openapi("SetSchoolLogo");

export const schoolLogoSchema = z
  .object({
    content_type: z.string().openapi({ example: "image/png" }),
    size_bytes: z.number().int(),
    status: z.enum(["ready", "checking", "rejected"]).openapi({
      description:
        "ready: scanned and served. checking: waiting for its malware scan, not served yet. " +
        "rejected: the scan found a problem or could not finish; upload another.",
    }),
    url: z.string().url().nullable().openapi({
      description: "A short-lived URL to show the logo; null unless ready and storage is set up.",
    }),
    url_expires_at: z.string().datetime().nullable(),
  })
  .openapi("SchoolLogo");

export const schoolIdentitySchema = z
  .object({
    name: z.string(),
    name_ar: z.string().nullable(),
    email: z.string().openapi({
      description: "The school's registration email. Read-only here: Studafy support changes it.",
    }),
    address: z.string().nullable(),
    phone: z.string().nullable(),
    logo: schoolLogoSchema.nullable(),
    updated_at: z.string().datetime().nullable().openapi({
      description: "When the address, phone or logo last changed; null if never set.",
    }),
  })
  .openapi("SchoolIdentity");

export const schoolLetterheadSchema = z
  .object({
    name: z.string(),
    name_ar: z.string().nullable(),
    address: z.string().nullable(),
    phone: z.string().nullable(),
    logo_url: z.string().url().nullable().openapi({
      description:
        "A short-lived URL to the logo, only once its malware scan has cleared it and storage is set up.",
    }),
    logo_url_expires_at: z.string().datetime().nullable(),
  })
  .openapi("SchoolLetterhead");

export type UpdateSchoolIdentityBody = z.infer<typeof updateSchoolIdentityBodySchema>;
export type SchoolIdentityResponse = z.infer<typeof schoolIdentitySchema>;
