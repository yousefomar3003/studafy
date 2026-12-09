import { usePortalBack } from "../../../layouts/portal/PortalBackLink";
import { useTranslation } from "../../../lib/i18n";

import { UnlinkedLists } from "./UnlinkedLists";

import "../families/families.css";

/**
 * Unlinked (`/portal/finance/unlinked`), gated by `billing:read` like the families list whose gap
 * it shows: enrolled students no guardian is linked to, and parent accounts linked to no child.
 * Neither is part of a family, so finance cannot reach them through one (no sibling discount, no
 * family statement or reminder, no parent who can see or pay the invoice). The lists themselves are
 * `UnlinkedLists`, which the admin console's Family links page shows too.
 */
export default function UnlinkedPage() {
  const { t } = useTranslation();
  usePortalBack("/portal/finance/families");

  return (
    <>
      <div className="families-header">
        <div>
          <h1>{t("finance.unlinked.title")}</h1>
          <p>{t("finance.unlinked.intro")}</p>
        </div>
      </div>

      <UnlinkedLists />
    </>
  );
}
