import { PERMISSIONS } from "@studafy/constants";
import { Button, Input, Table } from "@studafy/ui";
import { useDeferredValue, useState } from "react";

import { usePermissions } from "../../../lib/auth";
import { useTranslation } from "../../../lib/i18n";
import { childLabel } from "../../records/parents/ParentDetailsCard";
import { useParentDirectory } from "../../records/parents/queries";
import { EditFamilyLinkModal, UnlinkFamilyLinkDialog } from "../people-links/FamilyLinkActions";

import type { ParentSummary } from "../../records/parents/queries";
import type { FamilyLinkTarget } from "../people-links/FamilyLinkActions";

const COLUMN_COUNT = 4;

interface LinkRow {
  key: string;
  link: FamilyLinkTarget;
  childText: string;
}

function rowsOf(parents: readonly ParentSummary[], parentFallback: string): LinkRow[] {
  return parents.flatMap((parent) =>
    parent.children.map((child) => ({
      key: `${parent.user_id}:${child.student_id}`,
      childText: childLabel(child),
      link: {
        parentUserId: parent.user_id,
        studentId: child.student_id,
        relationship: child.relationship,
        parentName: parent.display_name ?? parent.email ?? parentFallback,
        childName: `${child.first_name} ${child.last_name}`.trim(),
      },
    })),
  );
}

/**
 * Every existing parent–child link, one row per link, read from the parent directory
 * (`GET /api/parents`, `user:read`) and searchable by the parent's name, email or Studafy ID. Each
 * row changes the relationship or moves the link to another household (`parent:link`), or removes
 * it (`parent:unlink`). The directory does not carry the household a link belongs to; the actions
 * look it up from the child's guardians when saved, so they also need `student:read`.
 */
export function LinkedFamilyLinks() {
  const { t } = useTranslation();
  const permissions = usePermissions();
  const canReadStudents = permissions.has(PERMISSIONS.STUDENT_READ);
  const canLink = canReadStudents && permissions.has(PERMISSIONS.PARENT_LINK);
  const canUnlink = canReadStudents && permissions.has(PERMISSIONS.PARENT_UNLINK);
  const [search, setSearch] = useState("");
  const deferred = useDeferredValue(search.trim());
  const directory = useParentDirectory(deferred);
  const [editing, setEditing] = useState<FamilyLinkTarget | null>(null);
  const [unlinking, setUnlinking] = useState<FamilyLinkTarget | null>(null);

  const rows = rowsOf(
    directory.data?.pages.flatMap((page) => page.parents) ?? [],
    t("records.principal.parentFallback"),
  );

  return (
    <>
      <div className="families-toolbar">
        <Input
          label={t("adminPeople.familyLinks.linked.search")}
          type="search"
          value={search}
          onChange={(event) => setSearch(event.target.value)}
        />
      </div>

      <Table caption={t("adminPeople.familyLinks.linked.caption")} hideCaption>
        <Table.Header>
          <Table.Row>
            <Table.HeaderCell>
              {t("adminPeople.familyLinks.linked.columns.parent")}
            </Table.HeaderCell>
            <Table.HeaderCell>{t("adminPeople.familyLinks.linked.columns.child")}</Table.HeaderCell>
            <Table.HeaderCell>
              {t("adminPeople.familyLinks.linked.columns.relationship")}
            </Table.HeaderCell>
            <Table.HeaderCell>
              {t("adminPeople.familyLinks.linked.columns.actions")}
            </Table.HeaderCell>
          </Table.Row>
        </Table.Header>
        <Table.Body
          columnCount={COLUMN_COUNT}
          loading={directory.isPending}
          empty={
            directory.isError
              ? t("adminPeople.familyLinks.linked.error")
              : t("adminPeople.familyLinks.linked.empty")
          }
        >
          {rows.map((row) => (
            <Table.Row key={row.key}>
              <Table.Cell>{row.link.parentName}</Table.Cell>
              <Table.Cell>{row.childText}</Table.Cell>
              <Table.Cell>{t(`records.parents.relationship.${row.link.relationship}`)}</Table.Cell>
              <Table.Cell style={{ whiteSpace: "nowrap" }}>
                {canLink ? (
                  <Button
                    type="button"
                    variant="tertiary"
                    aria-label={t("adminPeople.familyLinks.linked.editLabel", {
                      parent: row.link.parentName,
                      child: row.link.childName,
                    })}
                    onClick={() => setEditing(row.link)}
                  >
                    {t("adminPeople.familyLinks.linked.edit")}
                  </Button>
                ) : null}
                {canUnlink ? (
                  <Button
                    type="button"
                    variant="tertiary"
                    aria-label={t("adminPeople.familyLinks.linked.unlinkLabel", {
                      parent: row.link.parentName,
                      child: row.link.childName,
                    })}
                    onClick={() => setUnlinking(row.link)}
                  >
                    {t("adminPeople.familyLinks.linked.unlink")}
                  </Button>
                ) : null}
              </Table.Cell>
            </Table.Row>
          ))}
        </Table.Body>
      </Table>

      {directory.hasNextPage ? (
        <Button
          variant="secondary"
          loading={directory.isFetchingNextPage}
          onClick={() => void directory.fetchNextPage()}
        >
          {t("records.parents.loadMore")}
        </Button>
      ) : null}

      <EditFamilyLinkModal link={editing} onClose={() => setEditing(null)} allowMove />
      <UnlinkFamilyLinkDialog link={unlinking} onClose={() => setUnlinking(null)} />
    </>
  );
}
