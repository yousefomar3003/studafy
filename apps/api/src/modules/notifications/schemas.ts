import { z } from "@hono/zod-openapi";
import { NOTIFICATION_TYPES } from "@studafy/constants";
import { DELIVERED_NOTIFICATION_CHANNELS } from "@studafy/notification-templates";
import { uuidSchema, dateTimeSchema } from "@studafy/shared-schemas";

// ---------------------------------------------------------------------------
// Notification
// ---------------------------------------------------------------------------

const notificationTypeValues = Object.values(NOTIFICATION_TYPES) as [string, ...string[]];

export const notificationTypeSchema = z
  .enum(notificationTypeValues)
  .openapi({ description: "Kind of notification, mirroring app.notification_type." });

export const notificationSchema = z
  .object({
    id: uuidSchema.openapi({ description: "Primary key." }),
    school_id: uuidSchema.openapi({ description: "Owning school tenant." }),
    user_id: uuidSchema.openapi({ description: "Recipient user. Always the authenticated user." }),
    notification_type: notificationTypeSchema,
    title: z.string().min(1).openapi({ description: "Headline text." }),
    body: z.string().min(1).openapi({ description: "Body text." }),
    metadata: z.record(z.string(), z.unknown()).openapi({
      description:
        "Deep-link payload carrying entity identifiers only, never a copy of the referenced entity's text.",
    }),
    read_at: dateTimeSchema.nullable().openapi({
      description: "When the recipient read this. Null means unread.",
    }),
    created_at: dateTimeSchema,
    updated_at: dateTimeSchema,
  })
  .openapi("Notification");

export type Notification = z.infer<typeof notificationSchema>;

// ---------------------------------------------------------------------------
// List response
// ---------------------------------------------------------------------------

export const notificationListSchema = z
  .object({
    notifications: z.array(notificationSchema),
    next_cursor: z.string().nullable().openapi({
      description: "Opaque cursor for the next page. Null when no more results.",
    }),
  })
  .openapi("NotificationList");

// ---------------------------------------------------------------------------
// Unread count
// ---------------------------------------------------------------------------

export const unreadCountSchema = z
  .object({
    unread_count: z
      .number()
      .int()
      .nonnegative()
      .openapi({ description: "Number of unread notifications." }),
  })
  .openapi("UnreadCount");

// ---------------------------------------------------------------------------
// List query
// ---------------------------------------------------------------------------

export const notificationListQuerySchema = z
  .object({
    limit: z.coerce.number().int().min(1).max(100).default(20),
    cursor: z.string().min(1).optional(),
    // An explicit enum rather than z.coerce.boolean(): Boolean("false") is true, so coercion would
    // silently turn ?unread_only=false into the unread-only view. The literal string is unambiguous.
    unread_only: z
      .enum(["true", "false"])
      .optional()
      .openapi({ description: "When true, return only unread notifications." }),
  })
  .openapi("NotificationListQuery");

// ---------------------------------------------------------------------------
// Path params
// ---------------------------------------------------------------------------

export const notificationIdParamSchema = z
  .object({
    notificationId: z
      .string()
      .uuid()
      .openapi({
        param: { name: "notificationId", in: "path" },
        description: "Notification UUID.",
      }),
  })
  .openapi("NotificationIdParam");

// ---------------------------------------------------------------------------
// Preferences (ST-143)
// ---------------------------------------------------------------------------

// in_app and push only. app.notification_channel also has `email`, but Studafy sends no
// notification email, so it is neither offered in the matrix nor accepted on write.
const notificationChannelValues = [...DELIVERED_NOTIFICATION_CHANNELS] as [string, ...string[]];

export const notificationChannelSchema = z.enum(notificationChannelValues).openapi({
  description: "Delivery channel: the in-app inbox or phone push. Notifications are never emailed.",
});

/** One (type, channel) cell of the authenticated user's preference matrix, as currently in effect. */
export const notificationPreferenceSchema = z
  .object({
    notification_type: notificationTypeSchema,
    channel: notificationChannelSchema,
    enabled: z.boolean().openapi({
      description: "Whether this type is delivered on this channel. Absent rows default to true.",
    }),
    digest: z.boolean().openapi({
      description:
        "Retired with the email digest; always false. Kept so existing clients keep parsing.",
    }),
    mandatory: z.boolean().openapi({
      description:
        "When true, enabled cannot be set to false — the database rejects the write regardless of " +
        "caller.",
    }),
    digest_eligible: z.boolean().openapi({
      description:
        "Always false: no channel offers a digest. Kept so existing clients keep parsing.",
    }),
  })
  .openapi("NotificationPreference");

export type NotificationPreference = z.infer<typeof notificationPreferenceSchema>;

export const notificationPreferencesResponseSchema = z
  .object({
    preferences: z.array(notificationPreferenceSchema).openapi({
      description:
        "Every notification type crossed with each delivered channel (in_app, push), reflecting " +
        "any changes the user has since made.",
    }),
    attendance_alert_threshold: z
      .number()
      .int()
      .min(1)
      .max(365)
      .nullable()
      .openapi({
        description:
          "A parent's personal absence-count override, in addition to the school's own configured " +
          "threshold (app.attendance_alert_rules). Null means no personal override is set.",
      }),
  })
  .openapi("NotificationPreferences");

const notificationPreferenceUpdateSchema = z
  .object({
    notification_type: notificationTypeSchema,
    channel: notificationChannelSchema,
    enabled: z.boolean().optional(),
    digest: z.boolean().optional().openapi({
      description: "Retired with the email digest. Only false is accepted; true fails with 422.",
    }),
  })
  .refine((value) => value.enabled !== undefined || value.digest !== undefined, {
    message: "At least one of enabled or digest must be provided.",
  })
  .openapi("NotificationPreferenceUpdate");

export const updateNotificationPreferencesRequestSchema = z
  .object({
    preferences: z
      .array(notificationPreferenceUpdateSchema)
      .min(1)
      .max(100)
      .optional()
      .openapi({ description: "(type, channel) cells to update. Unlisted cells are left as-is." }),
    attendance_alert_threshold: z.number().int().min(1).max(365).nullable().optional().openapi({
      description: "Set a personal attendance-alert threshold, or null to clear the override.",
    }),
  })
  .refine(
    (value) => value.preferences !== undefined || value.attendance_alert_threshold !== undefined,
    { message: "At least one of preferences or attendance_alert_threshold must be provided." },
  )
  .openapi("UpdateNotificationPreferencesRequest");

export type UpdateNotificationPreferencesRequest = z.infer<
  typeof updateNotificationPreferencesRequestSchema
>;

// ---------------------------------------------------------------------------
// Quiet hours and the test notification
// ---------------------------------------------------------------------------

const wallClockTime = z
  .string()
  .regex(/^([01]\d|2[0-3]):[0-5]\d$/, "must be HH:MM (24-hour)")
  .nullable();

export const notificationQuietHoursSchema = z
  .object({
    start: wallClockTime.openapi({
      description: "Start of the quiet window, HH:MM in `timezone`. Null when quiet hours are off.",
    }),
    end: wallClockTime.openapi({
      description: "End of the quiet window, HH:MM in `timezone`. Null when quiet hours are off.",
    }),
    timezone: z.string().openapi({
      description: "The IANA time zone the window is read in (the user's, else the school's).",
    }),
  })
  .openapi("NotificationQuietHours");

export const updateNotificationQuietHoursRequestSchema = z
  .object({
    start: wallClockTime.openapi({ description: "HH:MM, or null to turn quiet hours off." }),
    end: wallClockTime.openapi({ description: "HH:MM, or null to turn quiet hours off." }),
  })
  .refine((value) => (value.start === null) === (value.end === null), {
    message: "start and end must both be set, or both be null.",
  })
  .refine((value) => value.start === null || value.start !== value.end, {
    message: "start and end must differ.",
  })
  .openapi("UpdateNotificationQuietHoursRequest");

/** The languages notifications are written in (the apps' languages). */
const NOTIFICATION_LANGUAGES = ["en", "ar"] as const;

export const notificationLanguageSchema = z
  .object({
    language: z.enum(NOTIFICATION_LANGUAGES).openapi({
      description: "The language the caller's notifications are written in from now on.",
    }),
  })
  .openapi("NotificationLanguageSetting");

export const updateNotificationLanguageRequestSchema = z
  .object({
    language: z.enum(NOTIFICATION_LANGUAGES).openapi({
      description: "The language the caller uses the app in.",
    }),
  })
  .openapi("UpdateNotificationLanguageRequest");

export const testNotificationResultSchema = z
  .object({
    notification_id: uuidSchema.openapi({ description: "The test notice added to the inbox." }),
  })
  .openapi("TestNotificationResult");
