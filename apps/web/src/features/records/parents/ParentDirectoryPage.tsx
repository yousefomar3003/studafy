import { PERMISSIONS } from "@studafy/constants";
import { Button, Input, Table } from "@studafy/ui";
import { useDeferredValue, useState } from "react";
import { Link } from "react-router-dom";

import { usePermissions } from "../../../lib/auth";
import { useTranslation } from "../../../lib/i18n";
import { DeactivateUserDialog } from "../../admin/users/DeactivateUserDialog";
import { EditUserModal } from "../../admin/users/EditUserModal";
import { ReactivateUserDialog } from "../../admin/users/ReactivateUserDialog";

import { childLabel, parentAccount } from "./ParentDetailsCard";
import { useParentDirectory } from "./queries";

import type { ParentSummary } from "./queries";
import type { EditableUser } from "../../admin/users/EditUserModal";

import "../../principal/school/principal-school.css";

const COLUMN_COUNT = 7;

/**
 * Parents (`/portal/principal/parents`): every parent of the school with their phone, email,
 * Studafy ID and children, searchable by name, email or ID. Each name opens the parent's page:
 * their contact details and their school-defined record. Gated on `user:read`; each row's Edit
 * (`user:update`) and Deactivate (`user:suspend`) / Reactivate (`user:update`) act on the parent's
 * account. A parent is never deleted: their history stays, and deactivating signs them out.
 */
export default function ParentDirectoryPage() {
  const { t } = useTranslation();
  const [search, setSearch] = useState("");
  const deferred = useDeferredValue(search.trim());
  const directory = useParentDirectory(deferred);
  const parents = directory.data?.pages.flatMap((page) => page.parents) ?? [];
  const permissions = usePermissions();
  const canUpdate = permissions.has(PERMISSIONS.USER_UPDATE);
  const canSuspend = permissions.has(PERMISSIONS.USER_SUSPEND);
  // Held as accounts, mapped once on click: the dialogs reset their form when `user` changes.
  const [editing, setEditing] = useState<EditableUser | null>(null);
  const [deactivating, setDeactivating] = useState<EditableUser | null>(null);
  const [reactivating, setReactivating] = useState<EditableUser | null>(null);
  const nameOf = (parent: ParentSummary) =>
    parent.display_name ?? parent.email ?? t("records.principal.parentFallback");

  return (
    <>
      <h1>{t("records.parents.title")}</h1>
      <p>{t("records.parents.description")}</p>

      <div className="principal-school__filters">
        <Input
          label={t("records.parents.search")}
          type="search"
          value={search}
          onChange={(event) => setSearch(event.target.value)}
        />
      </div>

      <Table caption={t("records.parents.title")} hideCaption>
        <Table.Header>
          <Table.Row>
            <Table.HeaderCell>{t("records.parents.columns.name")}</Table.HeaderCell>
            <Table.HeaderCell>{t("records.parents.columns.phone")}</Table.HeaderCell>
            <Table.HeaderCell>{t("records.parents.columns.children")}</Table.HeaderCell>
            <Table.HeaderCell>{t("records.parents.columns.email")}</Table.HeaderCell>
            <Table.HeaderCell>{t("records.parents.columns.memberId")}</Table.HeaderCell>
            <Table.HeaderCell>{t("records.parents.columns.status")}</Table.HeaderCell>
            <Table.HeaderCell>{t("records.parents.columns.actions")}</Table.HeaderCell>
          </Table.Row>
        </Table.Header>
        <Table.Body
          columnCount={COLUMN_COUNT}
          loading={directory.isPending}
          empty={directory.isError ? t("records.parents.error") : t("records.parents.empty")}
        >
          {parents.map((parent) => (
            <Table.Row key={parent.user_id}>
              {/* A name stays on one line; the long children column wraps instead. */}
              <Table.Cell style={{ whiteSpace: "nowrap" }}>
                <Link to={`/portal/principal/parents/${parent.user_id}`}>{nameOf(parent)}</Link>
              </Table.Cell>
              <Table.Cell>{parent.phone ? <span dir="ltr">{parent.phone}</span> : "—"}</Table.Cell>
              <Table.Cell>
                {parent.children.length === 0
                  ? "—"
                  : parent.children
                      .map(
                        (child) =>
                          `${childLabel(child)} · ${t(`records.parents.relationship.${child.relationship}`)}`,
                      )
                      .join(t("records.parents.listSeparator"))}
              </Table.Cell>
              <Table.Cell>{parent.email ?? "—"}</Table.Cell>
              <Table.Cell>
                {parent.member_code ? (
                  <span dir="ltr" style={{ whiteSpace: "nowrap" }}>
                    {parent.member_code}
                  </span>
                ) : (
                  "—"
                )}
              </Table.Cell>
              <Table.Cell>{t(`records.parents.status.${parent.status}`)}</Table.Cell>
              <Table.Cell style={{ whiteSpace: "nowrap" }}>
                {canUpdate ? (
                  <Button
                    type="button"
                    variant="tertiary"
                    aria-label={t("records.parents.actions.editLabel", { name: nameOf(parent) })}
                    onClick={() => setEditing(parentAccount(parent))}
                  >
                    {t("records.parents.actions.edit")}
                  </Button>
                ) : null}
                {canSuspend && parent.status !== "suspended" && parent.status !== "archived" ? (
                  <Button
                    type="button"
                    variant="tertiary"
                    aria-label={t("records.parents.actions.deactivateLabel", {
                      name: nameOf(parent),
                    })}
                    onClick={() => setDeactivating(parentAccount(parent))}
                  >
                    {t("records.parents.actions.deactivate")}
                  </Button>
                ) : null}
                {canUpdate && parent.status === "suspended" ? (
                  <Button
                    type="button"
                    variant="tertiary"
                    aria-label={t("records.parents.actions.reactivateLabel", {
                      name: nameOf(parent),
                    })}
                    onClick={() => setReactivating(parentAccount(parent))}
                  >
                    {t("records.parents.actions.reactivate")}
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

      <EditUserModal user={editing} onClose={() => setEditing(null)} canChangeRole={false} />
      <DeactivateUserDialog user={deactivating} onClose={() => setDeactivating(null)} />
      <ReactivateUserDialog user={reactivating} onClose={() => setReactivating(null)} />
    </>
  );
}
