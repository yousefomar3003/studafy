import { Button } from "@studafy/ui";
import { useParams } from "react-router-dom";

import { usePortalBack } from "../../../layouts/portal/PortalBackLink";
import { useFormatters, useTranslation } from "../../../lib/i18n";

import {
  CourseLevel,
  CreditsEarned,
  DocumentRankFact,
  GradeStatusText,
  GradeValue,
  gradeLetter,
  Num,
  Percent,
  QueryState,
  readyGrade,
  ResultValue,
  SubjectMarks,
  SubjectPercentage,
  WeightedGpa,
} from "./components";
import { setupHref } from "./context";
import { DiplomaSummary } from "./diploma";
import {
  DocumentLanguageScope,
  documentStudentName,
  localized,
  useDocumentText,
} from "./document-language";
import { DocumentContact, DocumentLogo, useSchoolLetterhead } from "./DocumentLetterhead";
import { useCertificate } from "./queries";
import { ReportNotesBlock } from "./ReportNotesBlock";

import type { SetupContext } from "./context";
import type { SchoolLetterhead } from "./DocumentLetterhead";
import type { CertificateContent } from "./queries";

/**
 * A certificate or report card exactly as issued: everything shown comes from the certificate's
 * stored `content`, never from current marks, so a reprint always matches the original. Revoked or
 * superseded certificates say so on screen and on paper.
 */
export function CertificateView({ ctx }: { ctx: SetupContext }) {
  const { t } = useTranslation();
  const { certificateId } = useParams();
  const certificate = useCertificate(certificateId);
  const letterhead = useSchoolLetterhead();
  usePortalBack(setupHref(ctx, "results"));

  return (
    <>
      <div className="ag-head ag-no-print">
        <Button type="button" onClick={() => window.print()} disabled={!certificate.data}>
          {t("academicGrading.certificate.print")}
        </Button>
      </div>
      <QueryState isPending={certificate.isPending} error={certificate.error}>
        {certificate.data ? (
          <>
            {certificate.data.status !== "issued" ? (
              <p className="ag-notice ag-certificate__void" role="note">
                {certificate.data.status === "revoked"
                  ? t("academicGrading.certificate.revoked", {
                      reason: certificate.data.revoke_reason ?? "—",
                    })
                  : t("academicGrading.certificate.superseded")}
              </p>
            ) : null}
            <CertificateDocument
              content={certificate.data.content}
              voided={certificate.data.status !== "issued"}
              letterhead={letterhead.data}
            />
          </>
        ) : null}
      </QueryState>
    </>
  );
}

/**
 * The document itself, in the language it was issued in (`content.language`): English, Arabic
 * (right to left) or both. Without one (documents issued before, or a school that leaves it to the
 * reader) it follows the reader's language, as it always did.
 */
export function CertificateDocument({
  content,
  voided,
  letterhead,
}: {
  content: CertificateContent;
  voided: boolean;
  /** The school's logo, address and phone today (the name is the one it was issued with). */
  letterhead?: SchoolLetterhead | null | undefined;
}) {
  return (
    <DocumentLanguageScope language={content.language}>
      <CertificateBody content={content} voided={voided} letterhead={letterhead} />
    </DocumentLanguageScope>
  );
}

function CertificateBody({
  content,
  voided,
  letterhead,
}: {
  content: CertificateContent;
  voided: boolean;
  letterhead: SchoolLetterhead | null | undefined;
}) {
  const { label: t, name, dir, lang } = useDocumentText();
  const { formatDate } = useFormatters();
  // Term columns, in the order the stored subjects list them (annual certificates only).
  // Certificates issued before credits existed have none: the column only appears when used.
  const hasCredits = content.subjects.some((subject) => typeof subject.credits === "number");
  const termColumns =
    content.kind === "annual_certificate"
      ? (content.subjects[0]?.terms ?? []).filter((term) => term.term_id !== null)
      : [];
  const title =
    content.kind === "annual_certificate"
      ? t("academicGrading.certificate.annualTitle")
      : t("academicGrading.certificate.termTitle", {
          term: localized(content.term?.name ?? "", content.term?.name_ar),
        });

  return (
    <article
      className={`ag-certificate${voided ? " ag-certificate--void" : ""}`}
      aria-labelledby="ag-certificate-title"
      dir={dir}
      lang={lang}
      data-document-language={content.language ?? "viewer"}
    >
      <header className="ag-certificate__header">
        <DocumentLogo letterhead={letterhead} />
        <p className="ag-certificate__school">
          {name(content.school.name, content.school.name_ar)}
        </p>
        <DocumentContact letterhead={letterhead} />
        <h2 id="ag-certificate-title" className="ag-certificate__title">
          {title}
        </h2>
        <p>
          {t("academicGrading.certificate.year", {
            year: localized(content.academic_year.name, content.academic_year.name_ar),
          })}
        </p>
      </header>

      <dl className="ag-certificate__facts">
        <div>
          <dt>{t("academicGrading.certificate.student")}</dt>
          <dd>{documentStudentName({ name }, content.student)}</dd>
        </div>
        <div>
          <dt>{t("academicGrading.certificate.admission")}</dt>
          <dd>{content.student.admission_number}</dd>
        </div>
        <div>
          <dt>{t("academicGrading.certificate.class")}</dt>
          <dd>
            {t("academicGrading.certificate.gradeSection", {
              grade: localized(content.grade_level_name, content.grade_level_name_ar),
              section: localized(content.section_name, content.section_name_ar),
            })}
          </dd>
        </div>
        <div>
          <dt>{t("academicGrading.certificate.serial")}</dt>
          <dd>{content.serial_number}</dd>
        </div>
      </dl>

      <table className="ag-certificate__table">
        <caption className="sf-visually-hidden">
          {t("academicGrading.certificate.subjectsCaption")}
        </caption>
        <thead>
          <tr>
            <th scope="col">{t("academicGrading.certificate.subject")}</th>
            {termColumns.map((term) => (
              <th scope="col" key={term.term_id}>
                {name(term.term_name ?? "", term.term_name_ar)}
              </th>
            ))}
            <th scope="col">{t("academicGrading.certificate.marks")}</th>
            <th scope="col">{t("academicGrading.certificate.percentage")}</th>
            <th scope="col">{t("academicGrading.certificate.grade")}</th>
            {hasCredits ? <th scope="col">{t("academicGrading.credits.column")}</th> : null}
            <th scope="col">{t("academicGrading.certificate.result")}</th>
          </tr>
        </thead>
        <tbody>
          {content.subjects.map((subject) => (
            <tr key={subject.code}>
              <th scope="row">
                {name(subject.name, subject.name_ar)}
                <CourseLevel level={subject.course_level} />
              </th>
              {termColumns.map((column) => {
                const term = subject.terms.find((entry) => entry.term_id === column.term_id);
                const termGrade = readyGrade(term?.display);
                return (
                  <td key={column.term_id}>
                    {termGrade ? (
                      <GradeValue display={termGrade} />
                    ) : (
                      <Percent value={term?.percentage} />
                    )}
                  </td>
                );
              })}
              <td>
                {subject.exempt || subject.descriptive ? (
                  "—"
                ) : (
                  <SubjectMarks
                    display={subject.display}
                    obtained={subject.marks_obtained}
                    max={subject.max_marks}
                  />
                )}
              </td>
              <td>
                {subject.exempt || subject.descriptive ? (
                  "—"
                ) : (
                  <SubjectPercentage display={subject.display} percentage={subject.percentage} />
                )}
              </td>
              <td>
                {gradeLetter(subject.display, subject.grade_label)}
                <WeightedGpa value={subject.weighted_gpa_points} />
              </td>
              {hasCredits ? (
                <td>
                  <Num value={subject.credits} />
                </td>
              ) : null}
              <td>
                <SubjectOutcome subject={subject} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>

      <DescriptiveSkills subjects={content.subjects} />
      <OutcomeAchievement subjects={content.subjects} />

      <dl className="ag-certificate__facts ag-certificate__overall">
        <div>
          <dt>{t("academicGrading.certificate.average")}</dt>
          <dd>
            <ResultValue
              display={content.overall.display}
              percentage={content.overall.average_percentage}
              weightedGpa={content.overall.weighted_gpa}
              grade={content.overall.display}
            />
          </dd>
        </div>
        {content.overall.credits_attempted == null ? null : (
          <div>
            <dt>{t("academicGrading.credits.label")}</dt>
            <dd>
              <CreditsEarned
                attempted={content.overall.credits_attempted}
                earned={content.overall.credits_earned}
              />
            </dd>
          </div>
        )}
        <DocumentRankFact rank={content.overall.class_rank} />
        {content.overall.diploma ? (
          <div>
            <dt>{t("academicGrading.diploma.column")}</dt>
            <dd>
              <DiplomaSummary diploma={content.overall.diploma} />
            </dd>
          </div>
        ) : null}
        <div>
          <dt>{t("academicGrading.certificate.total")}</dt>
          <dd>
            {content.overall.total_obtained === null ? (
              "—"
            ) : (
              <>
                <Num value={content.overall.total_obtained} /> /{" "}
                <Num value={content.overall.total_max} />
              </>
            )}
          </dd>
        </div>
        <div>
          <dt>{t("academicGrading.certificate.overallGrade")}</dt>
          <dd>{gradeLetter(content.overall.display, content.overall.grade_label)}</dd>
        </div>
        <div>
          <dt>{t("academicGrading.certificate.failedSubjects")}</dt>
          <dd>
            <Num value={content.overall.subjects_failed} />
          </dd>
        </div>
        <div>
          <dt>{t("academicGrading.certificate.outcome")}</dt>
          <dd>
            <strong>
              {t(`academicGrading.academicStatus.${content.overall.academic_status}`, {
                defaultValue: content.overall.academic_status,
              })}
            </strong>
          </dd>
        </div>
      </dl>

      <ReportNotesBlock content={content} />

      <footer className="ag-certificate__footer">
        <p>
          {t("academicGrading.certificate.issuedOn", {
            date: formatDate(new Date(content.issued_at), { dateStyle: "long" }),
          })}
          {content.issued_by.name
            ? ` — ${t("academicGrading.certificate.issuedBy", { name: content.issued_by.name })}`
            : null}
        </p>
        {content.reissue ? (
          <p className="ag-muted">
            {t("academicGrading.certificate.reissueNote", {
              serial: content.reissue.supersedes_serial,
              reason: content.reissue.reason,
            })}
          </p>
        ) : null}
        <div className="ag-certificate__signatures">
          {(["principal", "teacher", "stamp"] as const).map((role) => (
            <div key={role} className="ag-certificate__signature">
              <span className="ag-certificate__line" aria-hidden="true" />
              <span>{t(`academicGrading.certificate.signature.${role}`)}</span>
            </div>
          ))}
        </div>
      </footer>
    </article>
  );
}

/** A subject's pass/fail: the API's `display.status` when it sent one, else its `passed` flag. */
function SubjectOutcome({ subject }: { subject: CertificateContent["subjects"][number] }) {
  const { label: t } = useDocumentText();
  if (subject.exempt) return <>{t("academicGrading.certificate.exempt")}</>;
  const status = readyGrade(subject.display)?.status;
  if (status) return <GradeStatusText status={status} />;
  if (subject.passed === null) return <>—</>;
  return (
    <>
      {subject.passed
        ? t("academicGrading.certificate.pass")
        : t("academicGrading.certificate.fail")}
    </>
  );
}

/**
 * Subjects graded with descriptors (kindergarten, early primary): each skill and the descriptor
 * it was given, grouped by subject. Certificates issued before descriptive grading have none.
 */
function DescriptiveSkills({ subjects }: { subjects: CertificateContent["subjects"] }) {
  const { label: t, name } = useDocumentText();
  const descriptive = subjects.filter(
    (subject) => subject.descriptive && !subject.exempt && (subject.skills?.length ?? 0) > 0,
  );
  if (descriptive.length === 0) return null;
  return (
    <section className="ag-certificate__skills" aria-labelledby="ag-certificate-skills-heading">
      <h3 id="ag-certificate-skills-heading">{t("academicGrading.descriptive.skillsHeading")}</h3>
      {descriptive.map((subject) => (
        <table key={subject.code} className="ag-certificate__table">
          <caption>{name(subject.name, subject.name_ar)}</caption>
          <thead>
            <tr>
              <th scope="col">{t("academicGrading.descriptive.skillName")}</th>
              <th scope="col">{t("academicGrading.descriptive.skillGroup")}</th>
              <th scope="col">{t("academicGrading.descriptive.term")}</th>
              <th scope="col">{t("academicGrading.descriptive.descriptor")}</th>
            </tr>
          </thead>
          <tbody>
            {subject.skills!.map((skill, index) => (
              <tr key={`${skill.name}-${skill.term_name ?? "annual"}-${index}`}>
                <th scope="row">{skill.name}</th>
                <td>{skill.category_name}</td>
                <td>{skill.term_name ?? t("academicGrading.descriptive.annual")}</td>
                <td>{skill.descriptor_label ?? "—"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ))}
    </section>
  );
}

/**
 * Learning outcome achievement as finalized (000268), per subject: present only when the school
 * shows it on report cards. Documents issued before have none.
 */
function OutcomeAchievement({ subjects }: { subjects: CertificateContent["subjects"] }) {
  const { t, i18n } = useTranslation();
  const arabic = i18n.language.startsWith("ar");
  const withOutcomes = subjects.filter((subject) => (subject.outcomes?.length ?? 0) > 0);
  if (withOutcomes.length === 0) return null;
  return (
    <section className="ag-certificate__skills" aria-labelledby="ag-certificate-outcomes-heading">
      <h3 id="ag-certificate-outcomes-heading">{t("academicGrading.outcomes.reportHeading")}</h3>
      {withOutcomes.map((subject) => (
        <table key={subject.code} className="ag-certificate__table">
          <caption>{subject.name}</caption>
          <thead>
            <tr>
              <th scope="col">{t("academicGrading.outcomes.columns.code")}</th>
              <th scope="col">{t("academicGrading.outcomes.columns.text")}</th>
              <th scope="col">{t("academicGrading.outcomes.reportLevel")}</th>
            </tr>
          </thead>
          <tbody>
            {subject.outcomes!.map((outcome) => (
              <tr key={outcome.code}>
                <th scope="row">{outcome.code}</th>
                <td>{(arabic && outcome.text_ar) || outcome.text}</td>
                <td>
                  {outcome.level}
                  {outcome.label ? ` · ${(arabic && outcome.label_ar) || outcome.label}` : ""}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      ))}
    </section>
  );
}
