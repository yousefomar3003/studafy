import { Card } from "@studafy/ui";

import { usePortalBack } from "../layouts/portal/PortalBackLink";
import { useFormatters, useTranslation } from "../lib/i18n";

import { FileDropZone } from "./FileDropZone";
import { LinkButton } from "./LinkButton";

import "./import-page.css";

import type { ChangeEvent, ReactNode, Ref } from "react";

/** The three steps every import walks through: upload the file, check the preview, import. */
export type ImportStep = 1 | 2 | 3;

const STEP_KEYS = ["upload", "check", "import"] as const;

export interface ImportPageProps {
  title: string;
  intro: string;
  /**
   * Where the shell's Back link goes, when it isn't the route's parent page (an import opened from
   * somewhere else). Pages never draw a back link of their own (`usePortalBack`).
   */
  back?: string;
  /** The page listing this kind of import's past files, shown as a button in the header. */
  historyTo?: string;
  /** Which step the import is on; leave out for an import that has no preview. */
  step?: ImportStep;
  /** A problem with the whole import (a failed upload, a failed confirm), above the step. */
  banner?: string | null;
  children: ReactNode;
}

/**
 * The one layout every import page uses (school structure, students, teachers, custom lists): the
 * title and intro with the past imports button, the three numbered steps with the
 * current one marked, an error banner, then the step itself. Its upload step is `ImportUploadCard`,
 * which the import dialog (`ImportCsvButton`) shares through `ImportUpload`, so a file is picked the
 * same way everywhere.
 */
export function ImportPage({
  title,
  intro,
  back,
  historyTo,
  step,
  banner,
  children,
}: ImportPageProps) {
  const { t } = useTranslation();
  const { formatNumber } = useFormatters();
  usePortalBack(back);

  return (
    <div className="import-page">
      <header className="import-page__header">
        <div className="import-page__heading">
          <h1>{title}</h1>
          <p className="import-page__intro">{intro}</p>
        </div>
        {historyTo ? (
          <LinkButton href={historyTo} variant="secondary">
            {t("dataTransfer.page.history")}
          </LinkButton>
        ) : null}
      </header>

      {step ? (
        <ol className="import-page__steps" aria-label={t("dataTransfer.page.stepsLabel")}>
          {STEP_KEYS.map((key, index) => {
            const number = index + 1;
            const state = number < step ? "done" : number === step ? "current" : "todo";
            return (
              <li
                key={key}
                className="import-page__step"
                data-state={state}
                aria-current={state === "current" ? "step" : undefined}
              >
                <span className="import-page__step-number" aria-hidden="true">
                  {state === "done" ? "✓" : formatNumber(number)}
                </span>
                {t(`dataTransfer.page.steps.${key}`)}
              </li>
            );
          })}
        </ol>
      ) : null}

      {banner ? (
        <p role="alert" className="import-page__banner">
          {banner}
        </p>
      ) : null}

      <div className="import-page__body">{children}</div>
    </div>
  );
}

export interface ImportUploadProps {
  /** The template download buttons. */
  templates: ReactNode;
  /** What the template holds and how to fill it in. */
  templateHelp: ReactNode;
  /** Choices to make before uploading, such as the school year. */
  children?: ReactNode;
  fileLabel: string;
  inputId: string;
  inputRef?: Ref<HTMLInputElement>;
  accept: string;
  disabled?: boolean;
  onFile: (file: File) => void;
  /** Upload progress, shown under the file picker while the file is read or sent. */
  busy?: ReactNode;
}

/** The upload step's content: template buttons, how to fill it in, then the file picker. */
export function ImportUpload({
  templates,
  templateHelp,
  children,
  fileLabel,
  inputId,
  inputRef,
  accept,
  disabled,
  onFile,
  busy,
}: ImportUploadProps) {
  function handleChange(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (file) onFile(file);
  }

  return (
    <div className="import-page__upload">
      <div className="import-page__templates">{templates}</div>
      <div className="import-page__help">{templateHelp}</div>
      {children}
      <FileDropZone accept={accept} onFile={onFile} disabled={disabled}>
        <div className="import-page__file">
          <label className="sf-field__label" htmlFor={inputId}>
            {fileLabel}
          </label>
          <input
            ref={inputRef}
            id={inputId}
            type="file"
            accept={accept}
            onChange={handleChange}
            disabled={disabled}
          />
        </div>
      </FileDropZone>
      {busy}
    </div>
  );
}

/** The upload step on a page: `ImportUpload` in a card. */
export function ImportUploadCard({
  regionLabel,
  ...upload
}: ImportUploadProps & { regionLabel: string }) {
  return (
    <Card as="section" aria-label={regionLabel}>
      <Card.Body>
        <ImportUpload {...upload} />
      </Card.Body>
    </Card>
  );
}
