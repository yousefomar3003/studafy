import { useQuery } from "@tanstack/react-query";
import { Link, useParams } from "react-router-dom";

import { Loading } from "../../../../components/Loading";
import { useFormatters, useTranslation } from "../../../../lib/i18n";

import { fetchStructureImport, structureImportDetailKey } from "./queries";
import { StructureImportReview } from "./StructureImportReview";

import "../../students/students.css";
import "../../students/imports/imports.css";
import "./structure-import.css";

const BASE = "adminPeople.structureImport.history";

/**
 * One structure import (`/portal/admin/import/structure/history/:importId`), read-only: who
 * uploaded it and when, then its rows by sheet with what the import would do (not confirmed) or
 * did (confirmed), through the same review the import page shows. An unconfirmed import is not
 * resumed from here: the import page always starts from an upload, so the school uploads the file
 * again to confirm it.
 */
export default function StructureImportDetailPage() {
  const { importId = "" } = useParams<{ importId: string }>();
  const { t } = useTranslation();
  const { formatDate } = useFormatters();

  const record = useQuery({
    queryKey: structureImportDetailKey(importId),
    queryFn: () => fetchStructureImport(importId),
  });

  const back = <Link to="/portal/admin/import/structure/history">{t(`${BASE}.detail.back`)}</Link>;

  if (record.isPending) {
    return <Loading />;
  }
  if (record.isError || !record.data) {
    return (
      <>
        <p role="alert">{t(`${BASE}.detail.loadError`)}</p>
        {back}
      </>
    );
  }
  const data = record.data;
  const when = (iso: string) =>
    formatDate(new Date(iso), { dateStyle: "medium", timeStyle: "short" });

  return (
    <>
      <div className="students-list__header">
        <div>
          <h1>{t(`${BASE}.detail.title`, { name: data.file_name })}</h1>
          <p>
            {t(`${BASE}.detail.uploaded`, {
              date: when(data.created_at),
              name: data.uploaded_by_name ?? t(`${BASE}.unknownUser`),
            })}{" "}
            · {t(`${BASE}.status.${data.status}`)}
            {data.confirmed_at
              ? ` · ${t(`${BASE}.detail.confirmedOn`, { date: when(data.confirmed_at) })}`
              : null}
          </p>
        </div>
        <div className="students-list__header-actions">{back}</div>
      </div>

      {data.status === "validated" ? (
        <p className="import-history__notice">{t(`${BASE}.detail.notConfirmed`)}</p>
      ) : null}

      <div className="students-import__review">
        <StructureImportReview record={data} />
      </div>
    </>
  );
}
