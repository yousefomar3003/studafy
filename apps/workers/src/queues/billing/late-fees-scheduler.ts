/**
 * Schedulers for the late-fee run and the e-invoicing submissions (000300, 000301), on the billing
 * queue. `upsertJobScheduler` is idempotent: every worker boot upserts the same ids and patterns.
 */

import { JOB_NAMES, QUEUE_NAMES } from "@studafy/constants";
import { Queue } from "bullmq";

import type { ConnectionOptions } from "bullmq";

/**
 * 01:30 UTC every day: 04:30 in Amman and Riyadh, 05:30 in Dubai, before any school opens, and an
 * hour before the finance reconciliation (02:30) re-reads ERPNext. A late fee is a calendar-day
 * matter, so the school's own date (app.school_today) decides what is late, not the UTC hour.
 */
export const LATE_FEES_CRON_PATTERN = "30 1 * * *";
/** Every 5 minutes: an invoice reaches the tax authority shortly after it is issued. */
export const EINVOICE_SUBMISSIONS_CRON_PATTERN = "*/5 * * * *";

export async function scheduleLateFeeAndEInvoiceJobs(connection: ConnectionOptions): Promise<void> {
  const queue = new Queue(QUEUE_NAMES.BILLING, { connection });
  try {
    await queue.upsertJobScheduler(
      "billing-late-fees-daily",
      { pattern: LATE_FEES_CRON_PATTERN, tz: "UTC" },
      { name: JOB_NAMES.RUN_LATE_FEES },
    );
    await queue.upsertJobScheduler(
      "billing-einvoice-submissions",
      { pattern: EINVOICE_SUBMISSIONS_CRON_PATTERN, tz: "UTC" },
      { name: JOB_NAMES.RUN_EINVOICE_SUBMISSIONS },
    );
  } finally {
    await queue.close();
  }
}
