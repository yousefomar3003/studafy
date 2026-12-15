import { NOTIFICATION_TYPES } from "@studafy/constants";

import { NOTIFICATION_CHANNELS } from "./types";

import type { NotificationCatalog } from "./types";

export const NOTIFICATION_CATALOG = {
  [NOTIFICATION_TYPES.ASSIGNMENT_DUE_SOON]: {
    channels: [NOTIFICATION_CHANNELS.IN_APP, NOTIFICATION_CHANNELS.PUSH],
    metadataDefaults: {
      route: "/courses/{courseId}/assignments/{assignmentId}",
    },
  },
  [NOTIFICATION_TYPES.GRADE_POSTED]: {
    channels: [NOTIFICATION_CHANNELS.IN_APP, NOTIFICATION_CHANNELS.PUSH],
    metadataDefaults: {
      route: "/courses/{courseId}/grades",
    },
  },
  [NOTIFICATION_TYPES.ENROLLMENT_APPROVED]: {
    channels: [NOTIFICATION_CHANNELS.IN_APP, NOTIFICATION_CHANNELS.PUSH],
    metadataDefaults: {
      route: "/courses/{courseId}",
    },
  },
  [NOTIFICATION_TYPES.COURSE_PUBLISHED]: {
    channels: [NOTIFICATION_CHANNELS.IN_APP, NOTIFICATION_CHANNELS.PUSH],
    metadataDefaults: {
      route: "/courses/{courseId}",
    },
  },
  [NOTIFICATION_TYPES.DISCUSSION_REPLY]: {
    channels: [NOTIFICATION_CHANNELS.IN_APP, NOTIFICATION_CHANNELS.PUSH],
    metadataDefaults: {
      route: "/courses/{courseId}/discussions/{discussionId}",
    },
  },
  [NOTIFICATION_TYPES.STUDY_GROUP_INVITE]: {
    channels: [NOTIFICATION_CHANNELS.IN_APP, NOTIFICATION_CHANNELS.PUSH],
    metadataDefaults: {
      route: "/groups/{groupId}",
    },
  },
  [NOTIFICATION_TYPES.CERTIFICATE_ISSUED]: {
    channels: [NOTIFICATION_CHANNELS.IN_APP, NOTIFICATION_CHANNELS.PUSH],
    metadataDefaults: {
      route: "/certificates/{certificateId}",
    },
  },
  [NOTIFICATION_TYPES.SUPPORT_MESSAGE]: {
    channels: [NOTIFICATION_CHANNELS.IN_APP, NOTIFICATION_CHANNELS.PUSH],
    metadataDefaults: {
      route: "/support/tickets/{ticketId}",
    },
  },
  [NOTIFICATION_TYPES.ATTENDANCE_ALERT]: {
    channels: [NOTIFICATION_CHANNELS.IN_APP, NOTIFICATION_CHANNELS.PUSH],
    metadataDefaults: {
      route: "/courses/{courseId}/attendance",
    },
  },
  [NOTIFICATION_TYPES.ADMIN_ANNOUNCEMENT]: {
    channels: [NOTIFICATION_CHANNELS.IN_APP, NOTIFICATION_CHANNELS.PUSH],
    metadataDefaults: {
      route: "/announcements",
    },
  },
  [NOTIFICATION_TYPES.ANNOUNCEMENT]: {
    channels: [NOTIFICATION_CHANNELS.IN_APP, NOTIFICATION_CHANNELS.PUSH],
    metadataDefaults: {
      route: "/announcements",
    },
  },
  // File-scan outcomes (000088). Raised by the workers' file-scan queue directly into
  // app.notifications — no dispatch event today — so the catalog entries exist to keep
  // NotificationCatalog total and the route is empty; nothing routes to a quarantined file.
  [NOTIFICATION_TYPES.MATERIAL_SCAN_QUARANTINED]: {
    channels: [NOTIFICATION_CHANNELS.IN_APP, NOTIFICATION_CHANNELS.PUSH],
    metadataDefaults: {
      route: "",
    },
  },
  [NOTIFICATION_TYPES.MATERIAL_SCAN_FAILED]: {
    channels: [NOTIFICATION_CHANNELS.IN_APP, NOTIFICATION_CHANNELS.PUSH],
    metadataDefaults: {
      route: "",
    },
  },
  // OCR quality (000090). Raised by the ai-ingestion worker directly into app.notifications when an
  // OCR'd material has low-confidence pages — no dispatch event today, so the entry exists to keep
  // NotificationCatalog total and the route is empty; nothing links to a flagged page yet.
  [NOTIFICATION_TYPES.MATERIAL_OCR_LOW_CONFIDENCE]: {
    channels: [NOTIFICATION_CHANNELS.IN_APP, NOTIFICATION_CHANNELS.PUSH],
    metadataDefaults: {
      route: "",
    },
  },
  // Ingestion outcomes (000096). Raised by the ai-ingestion worker directly into
  // app.notifications — no dispatch event today, so the entries exist to keep NotificationCatalog
  // total and the routes are empty; nothing deep-links to a material detail page yet.
  [NOTIFICATION_TYPES.MATERIAL_INGESTED]: {
    channels: [NOTIFICATION_CHANNELS.IN_APP, NOTIFICATION_CHANNELS.PUSH],
    metadataDefaults: {
      route: "",
    },
  },
  [NOTIFICATION_TYPES.MATERIAL_INGEST_FAILED]: {
    channels: [NOTIFICATION_CHANNELS.IN_APP, NOTIFICATION_CHANNELS.PUSH],
    metadataDefaults: {
      route: "",
    },
  },
  // Parent<->teacher messaging (000126). Written by apps/api/src/modules/messaging directly into
  // app.notifications; the route is the thread itself, keyed by the metadata's conversation_id.
  [NOTIFICATION_TYPES.DIRECT_MESSAGE]: {
    channels: [NOTIFICATION_CHANNELS.IN_APP, NOTIFICATION_CHANNELS.PUSH],
    metadataDefaults: {
      route: "/messages/{conversationId}",
    },
  },
  // Fee notices to guardians (000152), written by apps/api/src/modules/finance/communications. A
  // notice about one child (an invoice, a payment) opens that child's fees screen in the parent app;
  // a family-wide one (a reminder, a statement) opens the household's fees overview.
  [NOTIFICATION_TYPES.FEE_INVOICE_ISSUED]: {
    channels: [NOTIFICATION_CHANNELS.IN_APP, NOTIFICATION_CHANNELS.PUSH],
    metadataDefaults: {
      route: "/parent/fees/{studentId}",
    },
  },
  [NOTIFICATION_TYPES.FEE_PAYMENT_RECEIVED]: {
    channels: [NOTIFICATION_CHANNELS.IN_APP, NOTIFICATION_CHANNELS.PUSH],
    metadataDefaults: {
      route: "/parent/fees/{studentId}",
    },
  },
  [NOTIFICATION_TYPES.FEE_PAYMENT_REMINDER]: {
    channels: [NOTIFICATION_CHANNELS.IN_APP, NOTIFICATION_CHANNELS.PUSH],
    metadataDefaults: {
      route: "/parent/fees",
    },
  },
  [NOTIFICATION_TYPES.FEE_STATEMENT]: {
    channels: [NOTIFICATION_CHANNELS.IN_APP, NOTIFICATION_CHANNELS.PUSH],
    metadataDefaults: {
      route: "/parent/fees",
    },
  },
  [NOTIFICATION_TYPES.LICENSE_SEAT_APPLE_RENEWAL]: {
    channels: [NOTIFICATION_CHANNELS.IN_APP, NOTIFICATION_CHANNELS.PUSH],
    metadataDefaults: {
      route: "/",
    },
  },
  [NOTIFICATION_TYPES.LICENSE_EXPIRING]: {
    channels: [NOTIFICATION_CHANNELS.IN_APP, NOTIFICATION_CHANNELS.PUSH],
    metadataDefaults: {
      route: "/",
    },
  },
  [NOTIFICATION_TYPES.LICENSE_INVOICE_DUE]: {
    channels: [NOTIFICATION_CHANNELS.IN_APP, NOTIFICATION_CHANNELS.PUSH],
    metadataDefaults: {
      route: "/",
    },
  },
  [NOTIFICATION_TYPES.LICENSE_INVOICE_OVERDUE]: {
    channels: [NOTIFICATION_CHANNELS.IN_APP, NOTIFICATION_CHANNELS.PUSH],
    metadataDefaults: {
      route: "/",
    },
  },
  [NOTIFICATION_TYPES.LICENSE_RECEIPT_UPLOADED]: {
    channels: [NOTIFICATION_CHANNELS.IN_APP, NOTIFICATION_CHANNELS.PUSH],
    metadataDefaults: {
      route: "/",
    },
  },
  [NOTIFICATION_TYPES.AI_REVENUE_SHARE_STATEMENTS_READY]: {
    channels: [NOTIFICATION_CHANNELS.IN_APP, NOTIFICATION_CHANNELS.PUSH],
    metadataDefaults: {
      route: "/portal/platform/ai-programme/statements",
    },
  },
  [NOTIFICATION_TYPES.LICENSE_AI_STOP_WARNING]: {
    channels: [NOTIFICATION_CHANNELS.IN_APP, NOTIFICATION_CHANNELS.PUSH],
    metadataDefaults: {
      route: "/",
    },
  },
  [NOTIFICATION_TYPES.LICENSE_AI_STOPPED]: {
    channels: [NOTIFICATION_CHANNELS.IN_APP, NOTIFICATION_CHANNELS.PUSH],
    metadataDefaults: {
      route: "/",
    },
  },
  // Everyday school events (000215). The route is the student's; a parent's row carries its own
  // (the parent home, or the alert center for attendance) in metadata.route.
  [NOTIFICATION_TYPES.ASSIGNMENT_PUBLISHED]: {
    channels: [NOTIFICATION_CHANNELS.IN_APP, NOTIFICATION_CHANNELS.PUSH],
    metadataDefaults: {
      route: "/courses/{courseId}/assignments/{assignmentId}",
    },
  },
  [NOTIFICATION_TYPES.ASSIGNMENT_GRADED]: {
    channels: [NOTIFICATION_CHANNELS.IN_APP, NOTIFICATION_CHANNELS.PUSH],
    metadataDefaults: {
      route: "/courses/{courseId}/assignments/{assignmentId}",
    },
  },
  [NOTIFICATION_TYPES.ATTENDANCE_MARKED]: {
    channels: [NOTIFICATION_CHANNELS.IN_APP, NOTIFICATION_CHANNELS.PUSH],
    metadataDefaults: {
      route: "/parent/alerts",
    },
  },
  // A class material turned visible (000228): the class's students. The route is the
  // mobile app's materials list narrowed to that class.
  [NOTIFICATION_TYPES.MATERIAL_PUBLISHED]: {
    channels: [NOTIFICATION_CHANNELS.IN_APP, NOTIFICATION_CHANNELS.PUSH],
    metadataDefaults: {
      route: "/classes/{classId}/materials",
    },
  },
  // Academic marks released (000230): the student and their parents. The route is the mobile app's
  // released-marks screen for that student (each recipient's row fills in its own student).
  [NOTIFICATION_TYPES.MARKS_RELEASED]: {
    channels: [NOTIFICATION_CHANNELS.IN_APP, NOTIFICATION_CHANNELS.PUSH],
    metadataDefaults: {
      route: "/students/{studentId}/marks",
    },
  },
  // Student AI opt-in (000239). A parent's notices open the app's Student AI screen; leadership's
  // daily summary opens the home screen (the opt-in list is on the web portal).
  [NOTIFICATION_TYPES.AI_OPTIN_AVAILABLE]: {
    channels: [NOTIFICATION_CHANNELS.IN_APP, NOTIFICATION_CHANNELS.PUSH],
    metadataDefaults: {
      route: "/parent/student-ai",
    },
  },
  [NOTIFICATION_TYPES.AI_OPTIN_CONFIRMED]: {
    channels: [NOTIFICATION_CHANNELS.IN_APP, NOTIFICATION_CHANNELS.PUSH],
    metadataDefaults: {
      route: "/parent/student-ai",
    },
  },
  [NOTIFICATION_TYPES.AI_OPTIN_SUMMARY]: {
    channels: [NOTIFICATION_CHANNELS.IN_APP, NOTIFICATION_CHANNELS.PUSH],
    metadataDefaults: {
      route: "/",
    },
  },
  // To the super admins (000278). The routes are the platform console's (web).
  [NOTIFICATION_TYPES.SCHOOL_APPLICATION_SUBMITTED]: {
    channels: [NOTIFICATION_CHANNELS.IN_APP, NOTIFICATION_CHANNELS.PUSH],
    metadataDefaults: {
      route: "/portal/platform/applications",
    },
  },
  [NOTIFICATION_TYPES.LICENSE_CHANGE_REQUESTED]: {
    channels: [NOTIFICATION_CHANNELS.IN_APP, NOTIFICATION_CHANNELS.PUSH],
    metadataDefaults: {
      route: "/portal/platform/licenses",
    },
  },
} as const satisfies NotificationCatalog;
