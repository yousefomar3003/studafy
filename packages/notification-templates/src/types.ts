import type { NotificationType } from "@studafy/constants";

export const NOTIFICATION_CHANNELS = {
  IN_APP: "in_app",
  PUSH: "push",
  EMAIL: "email",
} as const;

export type NotificationChannel =
  (typeof NOTIFICATION_CHANNELS)[keyof typeof NOTIFICATION_CHANNELS];

/**
 * The channels a notification is actually delivered on, and the only ones a user is offered a
 * preference for: the in-app inbox and phone push.
 *
 * Studafy sends no notification email (product decision, 2026-11). `email` stays in
 * NOTIFICATION_CHANNELS only because it mirrors the app.notification_channel enum and the rows
 * already stored under it; its templates in templates/ are still used as the long-form body of
 * some in-app notices. Nothing may deliver a notification on it, which is why the catalog's
 * `channels` is typed with this, not NotificationChannel.
 */
export const DELIVERED_NOTIFICATION_CHANNELS = [
  NOTIFICATION_CHANNELS.IN_APP,
  NOTIFICATION_CHANNELS.PUSH,
] as const;

export type DeliveredNotificationChannel = (typeof DELIVERED_NOTIFICATION_CHANNELS)[number];

export interface CatalogEntry {
  channels: DeliveredNotificationChannel[];
  metadataDefaults: Record<string, string>;
}

export type NotificationCatalog = Record<NotificationType, CatalogEntry>;

export interface NotificationTypeVars {
  ASSIGNMENT_DUE_SOON: {
    courseName: string;
    assignmentName: string;
    dueDate: string;
  };
  GRADE_POSTED: {
    courseName: string;
    assignmentName: string;
    grade: string;
  };
  ENROLLMENT_APPROVED: {
    courseName: string;
  };
  COURSE_PUBLISHED: {
    courseName: string;
  };
  DISCUSSION_REPLY: {
    courseName: string;
    discussionTitle: string;
    replierName: string;
  };
  STUDY_GROUP_INVITE: {
    groupName: string;
    inviterName: string;
  };
  CERTIFICATE_ISSUED: {
    courseName: string;
  };
  SUPPORT_MESSAGE: {
    subject: string;
  };
  ATTENDANCE_ALERT: {
    courseName: string;
    date: string;
  };
  ADMIN_ANNOUNCEMENT: {
    title: string;
    summary: string;
  };
  ANNOUNCEMENT: {
    title: string;
    summary: string;
  };
  MATERIAL_SCAN_QUARANTINED: {
    fileName: string;
    virus: string;
  };
  MATERIAL_SCAN_FAILED: {
    fileName: string;
  };
  MATERIAL_OCR_LOW_CONFIDENCE: {
    fileName: string;
    pages: string;
  };
  // Ingestion outcomes (000096). Raised by the ai-ingestion worker directly into
  // app.notifications when a material finishes ingestion or its retries were exhausted.
  MATERIAL_INGESTED: {
    fileName: string;
  };
  MATERIAL_INGEST_FAILED: {
    fileName: string;
  };
  // Parent<->teacher messaging (000126). Written by apps/api/src/modules/messaging directly into
  // app.notifications for the other participant of a thread.
  DIRECT_MESSAGE: {
    senderName: string;
    preview: string;
  };
  // Fee notices to guardians (000152). Written by apps/api/src/modules/finance/communications.
  // Amounts arrive already formatted with their currency ("600.000 JOD").
  FEE_INVOICE_ISSUED: {
    studentName: string;
    amount: string;
    dueDate: string;
  };
  FEE_PAYMENT_RECEIVED: {
    studentName: string;
    amount: string;
    receiptNumber: string;
  };
  FEE_PAYMENT_REMINDER: {
    familyName: string;
    amount: string;
    overdueCount: string;
  };
  FEE_STATEMENT: {
    familyName: string;
    outstanding: string;
    childCount: string;
  };
  LICENSE_SEAT_APPLE_RENEWAL: {
    schoolName: string;
    periodEnd: string;
  };
  LICENSE_EXPIRING: {
    schoolName: string;
    endsAt: string;
    daysLeft: string;
  };
  LICENSE_INVOICE_DUE: {
    schoolName: string;
    invoiceNumber: string;
    balance: string;
    dueDate: string;
  };
  LICENSE_INVOICE_OVERDUE: {
    schoolName: string;
    invoiceNumber: string;
    balance: string;
    dueDate: string;
  };
  LICENSE_RECEIPT_UPLOADED: {
    schoolName: string;
    invoiceNumber: string;
  };
  AI_REVENUE_SHARE_STATEMENTS_READY: {
    statements: string;
    schools: string;
    /** The month the statements cover, YYYY-MM. */
    month: string;
  };
  LICENSE_AI_STOP_WARNING: {
    schoolName: string;
    invoiceNumber: string;
    balance: string;
    dueDate: string;
    stopDate: string;
    daysLeft: string;
  };
  LICENSE_AI_STOPPED: {
    schoolName: string;
    invoiceNumber: string;
    balance: string;
    dueDate: string;
    stopDate: string;
  };
  /** `who` is "" for the student, "<child's name> · " for a parent. */
  ASSIGNMENT_PUBLISHED: {
    who: string;
    assignmentTitle: string;
    courseName: string;
    dueDate: string;
  };
  /** `result` is the localized "Score 17 / 20" line, or "Feedback is ready" without a score. */
  ASSIGNMENT_GRADED: {
    who: string;
    assignmentTitle: string;
    courseName: string;
    result: string;
  };
  /** `status` is the localized "absent" / "late". */
  ATTENDANCE_MARKED: {
    studentName: string;
    status: string;
    courseName: string;
    date: string;
  };
  /** `placement` is "" for an unscheduled material, else the localized " · Week 3, Monday". */
  MATERIAL_PUBLISHED: {
    materialTitle: string;
    courseName: string;
    placement: string;
  };
  /**
   * `released` is the localized line: "First exam marks are out for Mathematics" (one assessment)
   * or "Mathematics – Term 1 marks are released" (a whole period). `who` as in ASSIGNMENT_GRADED.
   */
  MARKS_RELEASED: {
    who: string;
    subjectName: string;
    released: string;
  };
  /** `price` is the formatted monthly price parents see, e.g. "6.00 USD". */
  /**
   * Parent-facing: never a price. The school tells parents the price (2026-11-18), so the
   * notification only says it is offered, for the school year, as part of the school fees.
   */
  AI_OPTIN_AVAILABLE: {
    childName: string;
    schoolName: string;
    closesOn: string;
  };
  /** Parent-facing, never a price or total; `startMonth` is "YYYY-MM". */
  AI_OPTIN_CONFIRMED: {
    childName: string;
    schoolName: string;
    startMonth: string;
  };
  /** Counts, as strings: new since the last summary, active in all, and waiting for a seat. */
  AI_OPTIN_SUMMARY: {
    newCount: string;
    totalCount: string;
    waitingCount: string;
  };
  /** To the super admins (000278): a school owner applied to join. */
  SCHOOL_APPLICATION_SUBMITTED: {
    schoolName: string;
    applicantName: string;
    /** "<city>, <country>". */
    place: string;
  };
  /** To the super admins (000278): a school asked for different licence terms. */
  LICENSE_CHANGE_REQUESTED: {
    schoolName: string;
    /** The request's note, as the school wrote it. */
    note: string;
  };
}
