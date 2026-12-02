import { Button, Card } from "@studafy/ui";
import { useInfiniteQuery } from "@tanstack/react-query";
import { Link } from "react-router-dom";

import { LinkButton } from "../../../../components/LinkButton";
import { useFormatters, useTranslation } from "../../../../lib/i18n";

import { fetchStructureImportHistoryPage, STRUCTURE_IMPORT_HISTORY_KEY } from "./queries";

import type { StructureImportSummary } from "./queries";

import "../../students/imports/imports.css";

const BASE = "adminPeople.structureImport.history";

/**
 * Structure import history (`/portal/admin/import/structure/history`): every school structure
 * import, newest first, with its year, who uploaded it, whether it was confirmed and what it
 * created. Each links to its rows (StructureImportDetailPage). Laid out like the student import
 * history (features/admin/students/imports/ImportHistoryPage.tsx).
 */
export default function StructureImportHistoryPage() {
  const { t } = useTranslation();

  const history = useInfiniteQuery({
    queryKey: STRUCTURE_IMPORT_HISTORY_KEY,
    queryFn: ({ pageParam }) => fetchStructureImportHistoryPage(pageParam),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (page) => page.next_cursor ?? undefined,
  });
  const imports = history.data?.pages.flatMap((page) => page.imports) ?? [];

  return (
    <>
      <div className="import-history__header">
        <div>
          <h1>{t(`${BASE}.title`)}</h1>
          <p>{t(`${BASE}.intro`)}</p>
        </div>
        <LinkButton href="/portal/admin/import/structure" variant="secondary">
          {t(`${BASE}.newImport`)}
        </LinkButton>
      </div>

      <div className="import-history__cards">
        <Card as="section" aria-labelledby="structure-history-heading">
          <Card.Body>
            <h2 id="structure-history-heading">{t(`${BASE}.heading`)}</h2>
            {history.isPending ? (
              <p role="status">{t(`${BASE}.loading`)}</p>
            ) : history.isError ? (
              <p role="alert">{t(`${BASE}.loadError`)}</p>
            ) : imports.length === 0 ? (
              <p>{t(`${BASE}.empty`)}</p>
            ) : (
              <HistoryTable imports={imports} />
            )}
            {history.hasNextPage ? (
              <Button
                type="button"
                variant="secondary"
                onClick={() => void history.fetchNextPage()}
                loading={history.isFetchingNextPage}
              >
                {t(`${BASE}.loadMore`)}
              </Button>
            ) : null}
          </Card.Body>
        </Card>
      </div>
    </>
  );
}

function HistoryTable({ imports }: { imports: StructureImportSummary[] }) {
  const { t } = useTranslation();
  const { formatDate, formatNumber } = useFormatters();
  const when = (iso: string) =>
    formatDate(new Date(iso), { dateStyle: "medium", timeStyle: "short" });

  return (
    <div className="import-history__table-wrap">
      <table className="import-history__table">
        <caption className="import-history__caption">{t(`${BASE}.caption`)}</caption>
        <thead>
          <tr>
            <th scope="col">{t(`${BASE}.columns.uploaded`)}</th>
            <th scope="col">{t(`${BASE}.columns.file`)}</th>
            <th scope="col">{t(`${BASE}.columns.year`)}</th>
            <th scope="col">{t(`${BASE}.columns.status`)}</th>
            <th scope="col">{t(`${BASE}.columns.rows`)}</th>
            <th scope="col">{t(`${BASE}.columns.by`)}</th>
            <th scope="col">{t(`${BASE}.columns.confirmed`)}</th>
          </tr>
        </thead>
        <tbody>
          {imports.map((item) => (
            <tr key={item.id}>
              <td>{when(item.created_at)}</td>
              <td>
                <Link to={`/portal/admin/import/structure/history/${item.id}`}>
                  {item.file_name}
                </Link>
              </td>
              <td>{item.academic_year_name}</td>
              <td>{t(`${BASE}.status.${item.status}`)}</td>
              <td>
                {item.status === "completed"
                  ? t(`${BASE}.countsCompleted`, {
                      created: formatNumber(item.created_rows ?? 0),
                      kept: formatNumber(item.exists_rows + (item.skipped_rows ?? 0)),
                      errors: formatNumber(item.error_rows + (item.failed_rows ?? 0)),
                    })
                  : t(`${BASE}.countsPreview`, {
                      create: formatNumber(item.create_rows),
                      kept: formatNumber(item.exists_rows),
                      errors: formatNumber(item.error_rows),
                    })}
              </td>
              <td>{item.uploaded_by_name ?? t(`${BASE}.unknownUser`)}</td>
              <td>{item.confirmed_at ? when(item.confirmed_at) : t(`${BASE}.notConfirmed`)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
