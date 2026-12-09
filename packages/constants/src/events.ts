/**
 * Domain event names, `resource.pastTenseAction`. Distinct from permissions (which express
 * "may this role act") — events express "this already happened" and are what consumers
 * subscribe to (e.g. for notifications, webhooks, audit logging).
 */
export const DOMAIN_EVENTS = {
  USER_CREATED: "user.created",
  USER_SUSPENDED: "user.suspended",
  USER_INVITED: "user.invited",

  INVITATION_SENT: "invitation.sent",
  INVITATION_REVOKED: "invitation.revoked",

  // Account deletion (ST-301/ST-302). DELETION_REQUESTED carries the one-time link for a deletion
  // requested from the public web page; DELETED is raised in the deletion transaction itself, from
  // either entry point, and drives the confirmation email.
  ACCOUNT_DELETION_REQUESTED: "account.deletionRequested",
  ACCOUNT_DELETED: "account.deleted",

  SCHOOL_REGISTERED: "school.registered",
  SCHOOL_VERIFICATION_EMAIL_SENT: "school.verificationEmailSent",
  SCHOOL_EMAIL_VERIFIED: "school.emailVerified",
  SCHOOL_CREATED: "school.created",

  ORGANIZATION_CREATED: "organization.created",
  ORGANIZATION_UPDATED: "organization.updated",

  COURSE_CREATED: "course.created",
  COURSE_PUBLISHED: "course.published",
  COURSE_ARCHIVED: "course.archived",

  ENROLLMENT_CREATED: "enrollment.created",
  ENROLLMENT_APPROVED: "enrollment.approved",
  ENROLLMENT_CANCELLED: "enrollment.cancelled",

  ASSIGNMENT_PUBLISHED: "assignment.published",
  ASSIGNMENT_DEADLINE_EXTENDED: "assignment.deadlineExtended",

  SUBMISSION_CREATED: "submission.created",
  SUBMISSION_GRADED: "submission.graded",
  SUBMISSION_RESUBMISSION_REQUESTED: "submission.resubmissionRequested",

  DISCUSSION_POSTED: "discussion.posted",
  DISCUSSION_MODERATED: "discussion.moderated",

  MATERIAL_UPLOADED: "material.uploaded",
  MATERIAL_AI_ENABLED: "material.aiEnabled",
  MATERIAL_AI_DISABLED: "material.aiDisabled",
  // Raised by the file-scan worker, in the same transaction that quarantines the material, once
  // ClamAV returned an infected verdict. The reporter's in-app notification is the row next to it;
  // consumers (e.g. an email alert for school admins) follow this event.
  MATERIAL_QUARANTINED: "material.quarantined",
  // The first time a material becomes `ready` -- the moment students can see and open it. Raised by
  // app.materials' trg_materials_published (000228) in the same transaction as that status change,
  // whichever path made it (the scan worker, AI ingestion, or AI being turned off mid-ingestion),
  // and never again for the same material (app.materials.published_at). The workers' notify
  // consumer tells the class's students (MATERIAL_PUBLISHED).
  MATERIAL_PUBLISHED: "material.published",

  STUDY_GROUP_CREATED: "studyGroup.created",
  STUDY_GROUP_JOINED: "studyGroup.joined",

  CERTIFICATE_ISSUED: "certificate.issued",
  CERTIFICATE_REVOKED: "certificate.revoked",

  // Academic marks reached the family (000229/000230): leadership approved a whole period's mark
  // sheet (assessmentId null) or one assessment released on its own. Emitted by the grading marks
  // service in the approval's transaction; the workers' notify consumer tells the section's students
  // with a released mark and their parents (MARKS_RELEASED). A sheet approval that also approves
  // pending single releases raises this once, for the sheet.
  MARKS_RELEASED: "marks.released",

  EXAM_SCHEDULED: "exam.scheduled",
  EXAM_UPDATED: "exam.updated",
  EXAM_CANCELLED: "exam.cancelled",

  TIMETABLE_APPROVED: "timetable.approved",
  TIMETABLE_REJECTED: "timetable.rejected",

  // Grade workflow — submission lifecycle and visibility transitions.
  GRADES_SUBMITTED: "grades.submitted",
  GRADES_PUBLISHED: "grades.published",

  // Attendance alerting (ST-110). Raised by the alert worker once a student's absences cross a
  // school's configured threshold and the linked parents have been notified — so consumers see
  // the breach, not each individual absence.
  ATTENDANCE_ALERT_RAISED: "attendance.alertRaised",
  // A register moved open -> submitted. The workers' notify consumer tells the parents of every
  // student it marks absent or late (ATTENDANCE_MARKED).
  ATTENDANCE_SESSION_SUBMITTED: "attendance.sessionSubmitted",

  // Retired digest emails. DIGEST_SENT was the per-parent attendance/fee digest and
  // NOTIFICATION_DIGEST_SENT the per-recipient notification digest. Studafy sends no notification
  // email, so nothing raises either any more; the names stay because outbox rows written before
  // that carry them, and the email dispatcher drops such a row unsent (RETIRED_EMAIL_EVENT_NAMES in
  // apps/workers/src/queues/notifications/email/resolve.ts).
  DIGEST_SENT: "digest.sent",
  NOTIFICATION_DIGEST_SENT: "notification.digestSent",

  // Finance reconciliation (ST-122). Raised by the daily reconciliation job when an installment
  // passes its due date and remains unpaid — triggers parent notification via the outbox relay.
  FEE_INSTALLMENT_OVERDUE: "fee.installmentOverdue",
  // Raised when the reconciliation job detects a cache-vs-ERPNext divergence that persists after
  // a self-healing re-pull. Contains exact entity IDs for manual investigation.
  FINANCE_RECONCILIATION_DIVERGENCE: "finance.reconciliationDivergence",

  // Notification dispatch (ST-139). Raised when a dispatch job has exhausted every retry and been
  // dead-lettered, so an operator can be paged. Note the name is two segments, not three:
  // app.outbox_events.event_name carries a CHECK of `^[a-z][a-zA-Z]*\.[a-z][a-zA-Z]*$`, and a
  // `notification.dispatch.failed` would be rejected at INSERT time — inside the very transaction
  // trying to record the failure, so the alert would be lost in production and nowhere else.
  NOTIFICATION_DISPATCH_FAILED: "notification.dispatchFailed",

  // Inbox read state (ST-142). Raised in the same transaction that applies `read_at`, carrying the
  // recipient's new unread count so a badge consumer can refresh event-driven without re-querying.
  // Two segments, not three, for the reason NOTIFICATION_DISPATCH_FAILED documents above.
  NOTIFICATION_READ: "notification.read",
  NOTIFICATION_ALL_READ: "notification.allRead",

  // Subscription state transitions (ST-133). Raised by the billing state machine inside the same
  // transaction that applies the status change, the audit row and — for a school leaving a live
  // state — the AI cascade. The entitlement invalidator consumes them to overwrite the entitlement
  // cache and is what makes a Stripe cancellation take effect within seconds rather than within the
  // access token's 15-minute lifetime.
  //
  // Two segments, not three, for the reason NOTIFICATION_DISPATCH_FAILED documents below:
  // `subscription.status.changed` would be rejected by the outbox CHECK constraint at INSERT time,
  // inside the webhook transaction recording the change.
  SUBSCRIPTION_STATUS_CHANGED: "subscription.statusChanged",
  AI_SUBSCRIPTION_STATUS_CHANGED: "aiSubscription.statusChanged",
  // A person's feature grants changed (a personal subscription in app.user_subscriptions, and from
  // session 2 a school-license seat). Raised by publishUserEntitlementChange beside the bump of
  // that user's `user` entitlement version; the invalidator floors the `ent:usr:{userId}` entry.
  USER_ENTITLEMENT_CHANGED: "userEntitlement.changed",

  // Grace-period dunning (ST-134). Raised by the billing dunning sweep, once per school subscription
  // per stage of the reminder sequence, for each recipient the reminder is addressed to (the
  // school's ORG_ADMIN users). The email dispatcher consumes it through the same channel as every
  // other transactional email. Two segments, not three, for the reason NOTIFICATION_DISPATCH_FAILED
  // documents below: `subscription.dunningReminderSent` would be rejected by the outbox CHECK at
  // INSERT time, inside the very transaction trying to record the reminder.
  SUBSCRIPTION_DUNNING_SENT: "subscription.dunningSent",

  // Nightly seat reconciliation (ST-136). Raised by the billing seat-reconciliation sweep, once per
  // school subscription in which the enrolled-student count drifted from the billed seat quantity,
  // for each ORG_ADMIN the drift report is addressed to. The email dispatcher consumes it through
  // the same channel as every other transactional email. Two segments, not three, for the reason
  // NOTIFICATION_DISPATCH_FAILED documents below: `subscription.seatDriftReported` would be
  // rejected by the outbox CHECK at INSERT time, inside the very transaction recording the report.
  SUBSCRIPTION_SEAT_DRIFT_REPORTED: "subscription.seatDriftReported",

  // AI subscription pause/resume on school suspension. Raised by the school-suspension service
  // (apps/api/src/modules/subscriptions/services/school-suspension-service.ts) inside the same
  // transaction that transitions the AI subscription to/from `paused`, once per affected student.
  // Distinct from AI_SUBSCRIPTION_STATUS_CHANGED above, which only drives entitlement-cache
  // invalidation: these are notification-worthy in their own right, addressed to the student, and
  // consumed by the email dispatcher the same way SUBSCRIPTION_DUNNING_SENT is.
  AI_SUBSCRIPTION_PAUSED: "aiSubscription.paused",
  AI_SUBSCRIPTION_RESUMED: "aiSubscription.resumed",

  // A student bought the AI add-on in the app and, before the store's purchase sheet opened, asked
  // for it to start straight away and acknowledged losing the 14-day right of withdrawal (EU
  // consumer law; Terms of Service 7.7). Raised by registerStorePurchase
  // (apps/api/src/modules/subscriptions/store/service.ts) in the transaction that records the
  // waiver, once per purchase, for a student with an email address: the email dispatcher sends the
  // confirmation on a durable medium the law asks for. A student without one sees it in the app.
  AI_STORE_PURCHASE_CONFIRMED: "aiSubscription.purchaseConfirmed",

  // A billing email about one instalment of a school licence invoice (000233): it is overdue (the
  // day after its due date), the licence's AI stops in 7 days unless it is paid, or the AI has
  // stopped for it. Raised by the workers' licence reminder job in the transaction that claims the
  // reminder (app.license_reminders), once per instalment and kind, for each billing recipient (the
  // school's admins and principals, and its verified contact email). Billing mail to the school's
  // paying contacts, like an invoice -- not a notification, so no notification preference applies.
  // The email dispatcher consumes it like every other transactional email.
  LICENSE_PAYMENT_EMAIL: "licenseInvoice.paymentEmail",

  // A guided-setup reminder (000274): a school admin, principal or finance officer whose setup
  // checklist has stalled is reminded what is left. Written by the workers' setup reminder job, one
  // event per email, for a person with reminders on (app.setup_reminders, at most 8) in a school
  // with them on (app.school_settings.setup_reminders_enabled). The email dispatcher sends it like
  // every other transactional email; the payload's unsubscribe token is the link that turns them off.
  SETUP_REMINDER_EMAIL: "setupGuide.reminderEmail",

  // A school asked Studafy for different licence terms (more seats, another tier, a new licence):
  // raised by createChangeRequest (apps/api/src/modules/licensing/service.ts) in the transaction that
  // inserts app.license_change_requests, once per request (000278). Two consumers: the outbox notify
  // consumer tells every super admin in-app (LICENSE_CHANGE_REQUESTED), and the email dispatcher
  // emails the onboarding inbox (platform setting onboarding.application_notification_email).
  LICENSE_CHANGE_REQUEST_CREATED: "licenseChangeRequest.created",

  // ERPNext finance doc-events. Ingested via verified webhooks and written into app.outbox_events
  // by the API, then relayed by the outbox-relay worker like any other domain event.
  ERPNEXT_INVOICE_SUBMITTED: "erpnext.invoiceSubmitted",
  ERPNEXT_FEE_DUE: "erpnext.feeDue",
  ERPNEXT_PAYMENT_RECEIVED: "erpnext.paymentReceived",
  ERPNEXT_CREDIT_NOTE_ISSUED: "erpnext.creditNoteIssued",
  ERPNEXT_FEE_STRUCTURE_SUBMITTED: "erpnext.feeStructureSubmitted",
} as const;

/**
 * ERPNext webhook doc-events that map to outbox event names. The webhook ingestion layer uses
 * this to translate the external `doc_event` + `action` pair into an internal event_name.
 */
export const ERPNEXT_DOC_EVENT_MAP: Record<string, DomainEvent | undefined> = {
  "Sales Invoice-submitted": DOMAIN_EVENTS.ERPNEXT_INVOICE_SUBMITTED,
  "Fee Schedule-submitted": DOMAIN_EVENTS.ERPNEXT_FEE_DUE,
  "Payment Entry-submitted": DOMAIN_EVENTS.ERPNEXT_PAYMENT_RECEIVED,
  "Sales Invoice-return": DOMAIN_EVENTS.ERPNEXT_CREDIT_NOTE_ISSUED,
  // Fee Structure, not Fee Schedule: a structure is the priced template, a schedule is one dated
  // application of it. They are separate DocTypes and only the schedule was mapped before (ST-119).
  "Fee Structure-submitted": DOMAIN_EVENTS.ERPNEXT_FEE_STRUCTURE_SUBMITTED,
};

export type DomainEvent = (typeof DOMAIN_EVENTS)[keyof typeof DOMAIN_EVENTS];
