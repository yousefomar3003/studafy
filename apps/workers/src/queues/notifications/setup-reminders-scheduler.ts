/**
 * Guided-setup reminder scheduler (000274). Registers the daily reminder run (setup-reminders.ts) as
 * a BullMQ Job Scheduler on the notifications queue, the same idempotent upsert-on-every-boot
 * pattern as the announcement publish sweep. registry.ts dispatches the job on its name.
 */

import { JOB_NAMES, QUEUE_NAMES } from "@studafy/constants";
import { Queue } from "bullmq";

import type { ConnectionOptions } from "bullmq";

/**
 * 07:00 UTC every day: 10:00 in Jordan (UTC+3 all year), mid-morning on a working day for the
 * school staff the reminders go to, rather than overnight.
 */
export const SETUP_REMINDERS_CRON_PATTERN = "0 7 * * *";

export const SETUP_REMINDERS_SCHEDULER_ID = "notifications-setup-reminders-daily";

export async function scheduleSetupRemindersJob(connection: ConnectionOptions): Promise<void> {
  const queue = new Queue(QUEUE_NAMES.NOTIFICATIONS, { connection });
  try {
    await queue.upsertJobScheduler(
      SETUP_REMINDERS_SCHEDULER_ID,
      { pattern: SETUP_REMINDERS_CRON_PATTERN, tz: "UTC" },
      { name: JOB_NAMES.RUN_SETUP_REMINDERS },
    );
  } finally {
    await queue.close();
  }
}
