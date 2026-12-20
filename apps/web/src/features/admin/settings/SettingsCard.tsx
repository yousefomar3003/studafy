import { Button, Card } from "@studafy/ui";

import { useTranslation } from "../../../lib/i18n";

import type { FormEvent, ReactNode } from "react";

export interface SettingsCardProps {
  title: string;
  /** The card's anchor, for links that land on it (`/portal/admin/settings#exam-system`). */
  id?: string;
  /** Section-level help text, shown under the title — in addition to the per-control `helperText`
   * each field carries, since "what does this section change" and "what does this one control do"
   * are different questions. */
  description: string;
  /** Omitted for a section with nothing to save (read-only details or links): the card then has no
   * form and no save footer, and otherwise looks like every other section. */
  onSubmit?: (event: FormEvent<HTMLFormElement>) => void;
  saving?: boolean;
  saveLabel?: string;
  children: ReactNode;
}

/**
 * Shared chrome for every settings section: a labelled `Card` with its own form and save action, so
 * each setting persists independently rather than through one page-wide submit — matching how
 * `StudentProfilePage`'s per-section cards each own their save. The one local abstraction this
 * feature shares, same rationale as `DashboardTile` for the dashboard tiles.
 */
export function SettingsCard({
  title,
  id,
  description,
  onSubmit,
  saving,
  saveLabel,
  children,
}: SettingsCardProps) {
  const { t } = useTranslation();
  return (
    <Card as="section" id={id} aria-label={title}>
      <Card.Header>
        <h2 className="settings-card__title">{title}</h2>
        <p className="settings-card__description">{description}</p>
      </Card.Header>
      {onSubmit ? (
        <form className="settings-card__form" onSubmit={onSubmit} noValidate aria-label={title}>
          <Card.Body>{children}</Card.Body>
          <Card.Footer>
            <Button type="submit" loading={saving}>
              {saveLabel ?? t("adminSchool.settings.saveChanges")}
            </Button>
          </Card.Footer>
        </form>
      ) : (
        <div className="settings-card__form">
          <Card.Body>{children}</Card.Body>
        </div>
      )}
    </Card>
  );
}
