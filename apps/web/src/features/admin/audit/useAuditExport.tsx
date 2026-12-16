import { ApiError } from "@studafy/api-client";
import { Card, useToast } from "@studafy/ui";
import { useQuery } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";

import { useTranslation } from "../../../lib/i18n";

import { useCreateAuditExport } from "./mutations";
import { auditExportJobQueryKey, fetchAuditExportJob } from "./queries";

import type { AuditExportJob, AuditLogFilters } from "./queries";

const EXPORT_POLL_MS = 1500;
const EXPORT_PENDING_STATUSES = new Set<AuditExportJob["status"]>(["queued", "processing"]);

/** Translation keys, resolved with `t()` at render time. */
const EXPORT_STATUS_LABEL_KEYS: Record<AuditExportJob["status"], string> = {
  queued: "adminSchool.audit.exportStatus.queued",
  processing: "adminSchool.audit.exportStatus.processing",
  completed: "adminSchool.audit.exportStatus.completed",
  failed: "adminSchool.audit.exportStatus.failed",
};

function apiErrorMessage(error: unknown, fallback: string): string {
  return error instanceof ApiError ? (error.detail ?? error.title) : fallback;
}

/**
 * The audit log's CSV export flow, shared by the school audit log and the finance activity log:
 * queue an export of the filters on screen, poll the job to a terminal state, and toast the
 * outcome. Render `job` with `AuditExportStatusCard`.
 */
export function useAuditExport() {
  const { t } = useTranslation();
  const { show } = useToast();
  const createExport = useCreateAuditExport();
  const [job, setJob] = useState<AuditExportJob | null>(null);
  const notifiedJobIdRef = useRef<string | null>(null);

  const pollQuery = useQuery({
    queryKey: auditExportJobQueryKey(job?.id ?? "none"),
    queryFn: () => fetchAuditExportJob(job?.id as string),
    enabled: job !== null && EXPORT_PENDING_STATUSES.has(job.status),
    refetchInterval: (query) => {
      const status = query.state.data?.status;
      return status && EXPORT_PENDING_STATUSES.has(status) ? EXPORT_POLL_MS : false;
    },
  });

  useEffect(() => {
    if (pollQuery.data) setJob(pollQuery.data);
  }, [pollQuery.data]);

  useEffect(() => {
    if (!job || notifiedJobIdRef.current === job.id) return;
    if (job.status === "completed") {
      notifiedJobIdRef.current = job.id;
      show({
        variant: "success",
        title: t("adminSchool.audit.export.ready"),
        description: t("adminSchool.audit.export.readyDescription"),
      });
    } else if (job.status === "failed") {
      notifiedJobIdRef.current = job.id;
      show({
        variant: "error",
        title: t("adminSchool.audit.export.failed"),
        description: job.failure_message ?? undefined,
      });
    }
  }, [job, show, t]);

  function start(filters: AuditLogFilters) {
    createExport.mutate(filters, {
      onSuccess: (created) => {
        setJob(created);
        show({
          variant: "info",
          title: t("adminSchool.audit.export.queued"),
          description: t("adminSchool.audit.export.queuedDescription"),
        });
      },
      onError: (error) => {
        show({
          variant: "error",
          title: t("adminSchool.audit.export.startFailed"),
          description: apiErrorMessage(error, t("adminSchool.audit.export.tryAgain")),
        });
      },
    });
  }

  return { job, start, pending: createExport.isPending };
}

/** The latest export's status, with its download link once it is ready. */
export function AuditExportStatusCard({ job }: { job: AuditExportJob | null }) {
  const { t } = useTranslation();
  if (!job) return null;
  return (
    <Card as="section" aria-label={t("adminSchool.audit.export.statusLabel")}>
      <Card.Body>
        <div className="audit-explorer__export-status">
          <span className="audit-explorer__export-status-pill" data-status={job.status}>
            {t(EXPORT_STATUS_LABEL_KEYS[job.status])}
          </span>
          {job.status === "completed" && job.download_url ? (
            <a href={job.download_url} target="_blank" rel="noreferrer">
              {t("adminSchool.audit.export.download")}
            </a>
          ) : null}
          {job.status === "failed" ? (
            <span>{job.failure_message ?? t("adminSchool.audit.export.failedFallback")}</span>
          ) : null}
        </div>
      </Card.Body>
    </Card>
  );
}
