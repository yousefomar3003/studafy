import { PERMISSIONS } from "@studafy/constants";
import { Select, Tabs } from "@studafy/ui";
import { useSearchParams } from "react-router-dom";

import { usePermissions } from "../../../lib/auth";
import { useTranslation } from "../../../lib/i18n";
import { UnlinkedLists } from "../../finance/unlinked/UnlinkedLists";

import { LinkedFamilyLinks } from "./LinkedFamilyLinks";

import "../../finance/families/families.css";

import type { UnlinkedListsFilter } from "../../finance/unlinked/UnlinkedLists";
import type { SelectOption } from "@studafy/ui";

const FILTERS: readonly UnlinkedListsFilter[] = ["all", "students", "parents"];

function parseFilter(value: string | null): UnlinkedListsFilter {
  return FILTERS.find((filter) => filter === value) ?? "all";
}

/**
 * Family links (`/portal/admin/family-links`), gated by `parent:link`: the school admin's view of
 * finance's Unlinked page -- enrolled students no guardian is linked to and parent accounts linked
 * to no child, each with its fix (the student's Guardians tab, or a picker for the parent's
 * children). The lists are finance's own `UnlinkedLists` and read the same endpoints, which allow
 * `billing:read` or `parent:link`.
 *
 * The filter narrows the page to one of the two lists and lives in `?show=` so a link (a setup
 * guide step, a help article) can open the list it means.
 *
 * A second tab, "Linked" (`?tab=linked`, needs `user:read`), lists the links that already exist,
 * each with its edit (relationship, household) and unlink actions.
 */
export default function FamilyLinksPage() {
  const { t } = useTranslation();
  const [searchParams, setSearchParams] = useSearchParams();
  const show = parseFilter(searchParams.get("show"));
  const permissions = usePermissions();
  const canSeeLinked = permissions.has(PERMISSIONS.USER_READ);
  const tab = canSeeLinked && searchParams.get("tab") === "linked" ? "linked" : "unlinked";

  const options: SelectOption<UnlinkedListsFilter>[] = [
    { value: "all", label: t("adminPeople.familyLinks.filter.all") },
    { value: "students", label: t("adminPeople.familyLinks.filter.students") },
    { value: "parents", label: t("adminPeople.familyLinks.filter.parents") },
  ];

  function changeFilter(value: UnlinkedListsFilter) {
    const next = new URLSearchParams(searchParams);
    if (value === "all") next.delete("show");
    else next.set("show", value);
    setSearchParams(next, { replace: true });
  }

  function changeTab(value: string) {
    const next = new URLSearchParams(searchParams);
    if (value === "linked") next.set("tab", "linked");
    else next.delete("tab");
    setSearchParams(next, { replace: true });
  }

  const unlinked = (
    <>
      <div className="families-toolbar">
        <Select
          label={t("adminPeople.familyLinks.filter.label")}
          options={options}
          value={show}
          onChange={changeFilter}
        />
      </div>

      <UnlinkedLists show={show} />
    </>
  );

  return (
    <>
      <div className="families-header">
        <div>
          <h1>{t("adminPeople.familyLinks.title")}</h1>
          <p>{t("adminPeople.familyLinks.description")}</p>
        </div>
      </div>

      {canSeeLinked ? (
        <Tabs value={tab} defaultValue="unlinked" onChange={changeTab}>
          <Tabs.List>
            <Tabs.Tab value="unlinked">{t("adminPeople.familyLinks.tabs.unlinked")}</Tabs.Tab>
            <Tabs.Tab value="linked">{t("adminPeople.familyLinks.tabs.linked")}</Tabs.Tab>
          </Tabs.List>
          <Tabs.Panel value="unlinked">{tab === "unlinked" ? unlinked : null}</Tabs.Panel>
          <Tabs.Panel value="linked">{tab === "linked" ? <LinkedFamilyLinks /> : null}</Tabs.Panel>
        </Tabs>
      ) : (
        unlinked
      )}
    </>
  );
}
