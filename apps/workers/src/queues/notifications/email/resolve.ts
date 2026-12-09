/**
 * Turn a claimed outbox row into an addressed, rendered email.
 *
 * The payload contracts live in apps/api/src/lib/events/schemas.ts and are enforced when the
 * event is emitted; the workers deliberately re-validate nothing and instead read exactly the
 * fields each template needs, casting to the shapes those schemas guarantee.
 */

import { DOMAIN_EVENTS } from "@studafy/constants";
import { findSetupStep } from "@studafy/setup-guide";

import {
  LICENSE_PAYMENT_TEMPLATES,
  renderAccountDeletionConfirmationEmail,
  renderAccountDeletionVerificationEmail,
  renderAiStorePurchaseConfirmationEmail,
  renderAiSubscriptionPausedEmail,
  renderAiSubscriptionResumedEmail,
  renderInvitationEmail,
  renderLicenseChangeRequestEmail,
  renderLicensePaymentEmail,
  renderSeatDriftEmail,
  renderSetupReminderEmail,
  renderSubscriptionDunningEmail,
  renderVerificationEmail,
} from "./templates";

import type { EmailTemplate, LicensePaymentEmailData, RenderedEmail } from "./templates";
import type { TransactionSql } from "postgres";

export interface ClaimedOutboxRow {
  id: string;
  school_id: string;
  event_name: string;
  payload: Record<string, unknown>;
  created_at: string;
}

export interface ResolvedEmail {
  template: EmailTemplate;
  recipient: string;
  content: RenderedEmail;
}

// The web app's invitation page (apps/web routes/invite/InvitePage), which checks the token and
// lets the invitee set a password or sign in with Google/Microsoft. Never the API's
// `/api/auth/invitations/{token}/activate`: that is a POST-only endpoint on another host, so a link
// to it opened the web app's 404 page.
const INVITATION_ACTION_PATH = "/invite/{token}";
// Pages, not API paths. FRONTEND_URL is the web app, which has no API behind it, and a GET from a
// mail scanner must not use up a one-time token or delete anything. The token rides in the
// fragment, which browsers never send to a server; the page calls the API when the user presses
// its button (apps/web VerifyEmailPage, ConfirmAccountDeletionPage).
const VERIFICATION_ACTION_PATH = "/verify-email#token={token}";
const ACCOUNT_DELETION_ACTION_PATH = "/legal/delete-account/confirm#token={token}";
// The public Terms of Service page (apps/web LegalDocumentPage), linked from purchase confirmations.
const TERMS_PATH = "/terms";
// The school portal's licence invoice page (apps/web features/license/InvoiceDetailPage).
const LICENSE_INVOICE_PATH = "/portal/license/invoices/{invoiceId}";
// The guided-setup checklist in the school portal (apps/web), and the public page that turns the
// setup reminders off. The unsubscribe token rides in the fragment, like the one-time links above:
// a mail scanner's GET must not unsubscribe anyone; the page calls the API when the person confirms.
const SETUP_GUIDE_PATH = "/portal/setup";
const SETUP_REMINDER_UNSUBSCRIBE_PATH = "/setup-reminders/unsubscribe#token={token}";
// The platform console's licences page, which holds the change request inbox (apps/web).
const LICENSE_CONSOLE_PATH = "/portal/platform/licenses";

/** The licence billing email payload the licence reminder job writes (000233). */
type LicensePaymentPayload = Omit<LicensePaymentEmailData, "schoolName" | "invoiceUrl"> & {
  email: string;
  invoiceId: string;
};

/**
 * The guided-setup reminder payload the setup reminder job writes (000274). schoolId and userId are
 * correlation handles; doneCount counts skipped steps as finished.
 */
interface SetupReminderPayload {
  email: string;
  locale: "en" | "ar";
  doneCount: number;
  totalCount: number;
  nextStepId: string | null;
  unsubscribeToken: string;
}

/**
 * A school's licence change request (000277), written by the API's createChangeRequest. schoolId,
 * requestId and requestedByUserId are correlation handles.
 */
interface LicenseChangeRequestPayload {
  note: string;
  studentSeats: number | null;
  teacherSeats: number | null;
  parentSeats: number | null;
  includeFamilyPlus: boolean | null;
  studentTier: string | null;
  teacherTier: string | null;
  parentTier: string | null;
  months: number | null;
  startsOn: string | null;
  paymentPlan: "monthly" | "yearly" | "custom" | null;
}

interface InvitationPayload {
  email: string;
  token: string;
  expiresAt: string;
}

interface VerificationPayload {
  email: string;
  token: string;
  expiresAt: string;
}

interface AccountDeletionRequestedPayload {
  email: string;
  token: string;
  expiresAt: string;
  schoolNames: string[];
}

interface AccountDeletedPayload {
  email: string;
  completesBy: string;
}

/**
 * The dunning reminder payload the billing sweep writes (ST-134). The schoolId and subscriptionId it
 * carries are correlation handles for subscribers; this renderer needs only the fields below.
 */
interface SubscriptionDunningPayload {
  email: string;
  planName: string;
  dueDate: string;
  gracePeriodEndsAt: string;
}

/**
 * The seat-drift report payload the billing sweep writes (ST-136). Same convention as the dunning
 * payload below: schoolId/subscriptionId are correlation handles; this renderer needs only the
 * fields the template uses.
 */
interface SeatDriftPayload {
  email: string;
  planName: string;
  activeSeatCount: number;
  billedSeatCount: number;
  direction: "upgrade" | "downgrade";
  proratedAmountMinor: number | null;
  currency: string | null;
  effectivePeriodEnd: string | null;
}

/**
 * The AI subscription pause/resume payload the school-suspension service writes (school
 * suspension/reactivation). schoolId/aiSubscriptionId/studentId are correlation handles; this
 * renderer needs only `email` -- the recipient is the student, not an ORG_ADMIN.
 */
interface AiSubscriptionPauseResumePayload {
  email: string;
}

/**
 * The AI add-on purchase confirmation payload registerStorePurchase writes (000195).
 * schoolId/aiSubscriptionId/studentId are correlation handles; the recipient is the student.
 */
interface AiStorePurchaseConfirmedPayload {
  email: string;
  platform: "apple" | "google";
  acknowledgedAt: string;
  recordedAt: string;
  termsVersion: string;
}

/**
 * Resolve one claimed row to the email to send. `frontendUrl` and `schoolName` come from the
 * caller (the dispatcher resolves the school name once per poll cycle) so this stays pure, and so
 * does `platformInbox` (the onboarding inbox platform setting), which only the staff-facing events
 * need: one that finds it unset throws, so the dispatcher retries it on its backoff and
 * dead-letters it if the setting stays empty.
 */
export function resolveEmail(
  row: ClaimedOutboxRow,
  context: { frontendUrl: string; schoolName: string; platformInbox?: string | null },
): ResolvedEmail {
  switch (row.event_name) {
    case DOMAIN_EVENTS.INVITATION_SENT: {
      const payload = row.payload as unknown as InvitationPayload;
      return {
        template: "invitation",
        recipient: payload.email,
        content: renderInvitationEmail({
          schoolName: context.schoolName,
          actionUrl: `${context.frontendUrl}${INVITATION_ACTION_PATH.replace("{token}", payload.token)}`,
          expiresAt: payload.expiresAt,
        }),
      };
    }
    case DOMAIN_EVENTS.SCHOOL_VERIFICATION_EMAIL_SENT: {
      const payload = row.payload as unknown as VerificationPayload;
      return {
        template: "verification",
        recipient: payload.email,
        content: renderVerificationEmail({
          schoolName: context.schoolName,
          actionUrl: `${context.frontendUrl}${VERIFICATION_ACTION_PATH.replace("{token}", payload.token)}`,
          expiresAt: payload.expiresAt,
        }),
      };
    }
    case DOMAIN_EVENTS.SUBSCRIPTION_DUNNING_SENT: {
      const payload = row.payload as unknown as SubscriptionDunningPayload;
      return {
        template: "dunning",
        recipient: payload.email,
        content: renderSubscriptionDunningEmail({
          schoolName: context.schoolName,
          planName: payload.planName,
          dueDate: payload.dueDate,
          gracePeriodEndsAt: payload.gracePeriodEndsAt,
        }),
      };
    }
    case DOMAIN_EVENTS.SUBSCRIPTION_SEAT_DRIFT_REPORTED: {
      const payload = row.payload as unknown as SeatDriftPayload;
      return {
        template: "seat-drift",
        recipient: payload.email,
        content: renderSeatDriftEmail({
          schoolName: context.schoolName,
          planName: payload.planName,
          activeSeatCount: payload.activeSeatCount,
          billedSeatCount: payload.billedSeatCount,
          direction: payload.direction,
          proratedAmountMinor: payload.proratedAmountMinor,
          currency: payload.currency,
          effectivePeriodEnd: payload.effectivePeriodEnd,
        }),
      };
    }
    case DOMAIN_EVENTS.AI_SUBSCRIPTION_PAUSED: {
      const payload = row.payload as unknown as AiSubscriptionPauseResumePayload;
      return {
        template: "ai-subscription-paused",
        recipient: payload.email,
        content: renderAiSubscriptionPausedEmail({ schoolName: context.schoolName }),
      };
    }
    case DOMAIN_EVENTS.AI_SUBSCRIPTION_RESUMED: {
      const payload = row.payload as unknown as AiSubscriptionPauseResumePayload;
      return {
        template: "ai-subscription-resumed",
        recipient: payload.email,
        content: renderAiSubscriptionResumedEmail({ schoolName: context.schoolName }),
      };
    }
    case DOMAIN_EVENTS.ACCOUNT_DELETION_REQUESTED: {
      const payload = row.payload as unknown as AccountDeletionRequestedPayload;
      return {
        template: "account-deletion-verification",
        recipient: payload.email,
        content: renderAccountDeletionVerificationEmail({
          schoolNames: payload.schoolNames,
          actionUrl: `${context.frontendUrl}${ACCOUNT_DELETION_ACTION_PATH.replace("{token}", payload.token)}`,
          expiresAt: payload.expiresAt,
        }),
      };
    }
    case DOMAIN_EVENTS.ACCOUNT_DELETED: {
      const payload = row.payload as unknown as AccountDeletedPayload;
      return {
        template: "account-deletion-confirmation",
        recipient: payload.email,
        content: renderAccountDeletionConfirmationEmail({
          schoolName: context.schoolName,
          completesBy: payload.completesBy,
        }),
      };
    }
    case DOMAIN_EVENTS.AI_STORE_PURCHASE_CONFIRMED: {
      const payload = row.payload as unknown as AiStorePurchaseConfirmedPayload;
      return {
        template: "ai-store-purchase-confirmation",
        recipient: payload.email,
        content: renderAiStorePurchaseConfirmationEmail({
          platform: payload.platform,
          acknowledgedAt: payload.acknowledgedAt,
          recordedAt: payload.recordedAt,
          termsVersion: payload.termsVersion,
          termsUrl: `${context.frontendUrl}${TERMS_PATH}`,
        }),
      };
    }
    case DOMAIN_EVENTS.LICENSE_PAYMENT_EMAIL: {
      const payload = row.payload as unknown as LicensePaymentPayload;
      return {
        template: LICENSE_PAYMENT_TEMPLATES[payload.kind],
        recipient: payload.email,
        content: renderLicensePaymentEmail({
          ...payload,
          schoolName: context.schoolName,
          invoiceUrl: `${context.frontendUrl}${LICENSE_INVOICE_PATH.replace("{invoiceId}", payload.invoiceId)}`,
        }),
      };
    }
    case DOMAIN_EVENTS.SETUP_REMINDER_EMAIL: {
      const payload = row.payload as unknown as SetupReminderPayload;
      const locale = payload.locale === "ar" ? "ar" : "en";
      // A step id the list no longer has (renamed or removed since the event was written) links to
      // the whole guide rather than to a page that may not exist.
      const step = payload.nextStepId ? findSetupStep(payload.nextStepId) : undefined;
      const guideUrl = `${context.frontendUrl}${SETUP_GUIDE_PATH}`;
      return {
        template: "setup-reminder",
        recipient: payload.email,
        content: renderSetupReminderEmail({
          locale,
          schoolName: context.schoolName,
          doneCount: payload.doneCount,
          totalCount: payload.totalCount,
          nextStepTitle: step ? step.title[locale] : null,
          nextStepWhy: step ? step.why[locale] : null,
          nextStepUrl: step ? `${context.frontendUrl}${step.path}` : guideUrl,
          guideUrl,
          unsubscribeUrl: `${context.frontendUrl}${SETUP_REMINDER_UNSUBSCRIBE_PATH.replace("{token}", payload.unsubscribeToken)}`,
        }),
      };
    }
    case DOMAIN_EVENTS.LICENSE_CHANGE_REQUEST_CREATED: {
      const payload = row.payload as unknown as LicenseChangeRequestPayload;
      if (!context.platformInbox) {
        throw new Error(`platform setting ${PLATFORM_INBOX_SETTING} is not set`);
      }
      return {
        template: "license-change-request",
        recipient: context.platformInbox,
        content: renderLicenseChangeRequestEmail({
          schoolName: context.schoolName,
          note: payload.note,
          studentSeats: payload.studentSeats,
          teacherSeats: payload.teacherSeats,
          parentSeats: payload.parentSeats,
          includeFamilyPlus: payload.includeFamilyPlus,
          studentTier: payload.studentTier,
          teacherTier: payload.teacherTier,
          parentTier: payload.parentTier,
          months: payload.months,
          startsOn: payload.startsOn,
          paymentPlan: payload.paymentPlan,
          requestedAt: new Date(row.created_at).toISOString(),
          consoleUrl: `${context.frontendUrl}${LICENSE_CONSOLE_PATH}`,
        }),
      };
    }
    default:
      throw new Error(`no email template for outbox event ${row.event_name}`);
  }
}

/**
 * Outbox events the dispatcher still claims but never sends: the retired daily digest emails.
 * Studafy sends no notification email (see retired-digests.ts). Nothing produces these any more;
 * a row written before that is marked dispatched without a send, so it can never go out late.
 *
 * They stay in EMAIL_EVENT_NAMES so the claim keeps matching idx_outbox_events_school_email_claim
 * (000199) and app.outbox_pending_school_ids('email') (000216) exactly. Dropping them from the list
 * alone would leave such a row pending in discovery but unclaimable, and its school would be
 * visited every cycle forever.
 */
export const RETIRED_EMAIL_EVENT_NAMES: ReadonlySet<string> = new Set([
  DOMAIN_EVENTS.DIGEST_SENT,
  DOMAIN_EVENTS.NOTIFICATION_DIGEST_SENT,
]);

/** The outbox event names the dispatcher claims. Everything else is out of the email channel's scope. */
export const EMAIL_EVENT_NAMES: readonly string[] = [
  DOMAIN_EVENTS.INVITATION_SENT,
  DOMAIN_EVENTS.SCHOOL_VERIFICATION_EMAIL_SENT,
  // Retired: claimed only to be dropped unsent (RETIRED_EMAIL_EVENT_NAMES above).
  DOMAIN_EVENTS.DIGEST_SENT,
  DOMAIN_EVENTS.NOTIFICATION_DIGEST_SENT,
  DOMAIN_EVENTS.SUBSCRIPTION_DUNNING_SENT,
  DOMAIN_EVENTS.SUBSCRIPTION_SEAT_DRIFT_REPORTED,
  DOMAIN_EVENTS.AI_SUBSCRIPTION_PAUSED,
  DOMAIN_EVENTS.AI_SUBSCRIPTION_RESUMED,
  DOMAIN_EVENTS.ACCOUNT_DELETION_REQUESTED,
  DOMAIN_EVENTS.ACCOUNT_DELETED,
  DOMAIN_EVENTS.AI_STORE_PURCHASE_CONFIRMED,
  DOMAIN_EVENTS.LICENSE_PAYMENT_EMAIL,
  // Guided-setup reminders (000274), written by the setup reminder job (../setup-reminders.ts).
  DOMAIN_EVENTS.SETUP_REMINDER_EMAIL,
  // A school's licence change request, to the onboarding inbox (000277).
  DOMAIN_EVENTS.LICENSE_CHANGE_REQUEST_CREATED,
];

/**
 * The platform setting naming the onboarding inbox: new applications (school-applications.ts) and
 * licence change requests are emailed there.
 */
export const PLATFORM_INBOX_SETTING = "onboarding.application_notification_email";

/** The onboarding inbox, or null when the setting is empty. */
export async function loadPlatformInbox(tx: TransactionSql): Promise<string | null> {
  const [row] = await tx<{ text_value: string | null }[]>`
    SELECT text_value FROM app.platform_settings WHERE key = ${PLATFORM_INBOX_SETTING}
  `;
  return row?.text_value?.trim() || null;
}
