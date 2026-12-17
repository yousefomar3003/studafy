import { PERMISSIONS } from "@studafy/constants";
import { Card } from "@studafy/ui";
import { useQueryClient } from "@tanstack/react-query";

import { useImportCsvFlow } from "../../../components/ImportCsvFlow";
import { ImportPage } from "../../../components/ImportPage";
import { api } from "../../../lib/api";
import { usePermissions } from "../../../lib/auth";
import { useTranslation } from "../../../lib/i18n";

import { EMPLOYMENT_STATUSES, TEACHERS_KEY } from "./queries";

import type { EmploymentStatus } from "./queries";
import type { ImportSpec } from "../../../lib/data-transfer";

interface CreateTeacher {
  display_name: string;
  employee_number: string;
  phone: string;
  email?: string;
  hire_date?: string;
  employment_status: EmploymentStatus;
}

/**
 * Teachers from a file, one `POST /api/teachers` per row: name, employee number and phone number
 * (required, so the school can reach every teacher), optionally an email (teachers without one
 * sign in with their TCH- ID) and a hire date. A new teacher starts
 * active unless the file says otherwise. Unknown columns can be kept as staff record fields for the
 * teachers created.
 */
function useTeacherImportSpec(): ImportSpec<CreateTeacher> {
  const { t } = useTranslation();
  const permissions = usePermissions();
  return {
    templateName: "teachers",
    fields: [
      {
        key: "display_name",
        label: t("adminPeople.teachers.columns.name"),
        required: true,
        maxLength: 200,
        example: "Sara Haddad",
      },
      {
        key: "employee_number",
        label: t("adminPeople.teachers.employeeNumber"),
        required: true,
        maxLength: 100,
        example: "EMP-001",
      },
      {
        key: "phone",
        label: t("adminPeople.teachers.phone"),
        required: true,
        type: "phone",
        maxLength: 50,
        example: "+962 79 123 4567",
      },
      {
        key: "email",
        label: t("adminPeople.teachers.emailOptional"),
        type: "email",
        maxLength: 320,
        example: "sara.haddad@school.edu.jo",
      },
      {
        key: "hire_date",
        label: t("adminPeople.teachers.hireDate"),
        type: "date",
        example: "2026-09-01",
      },
      {
        key: "employment_status",
        label: t("adminPeople.teachers.status"),
        options: EMPLOYMENT_STATUSES,
        example: "active",
      },
    ],
    toRecord: (values) => ({
      display_name: String(values.display_name),
      employee_number: String(values.employee_number),
      phone: String(values.phone),
      ...(values.email ? { email: String(values.email) } : {}),
      ...(values.hire_date ? { hire_date: String(values.hire_date) } : {}),
      employment_status: (values.employment_status as EmploymentStatus | null) ?? "active",
    }),
    create: async (body) => {
      const { data } = await api.POST("/api/teachers", { body });
      if (!data) throw new Error("Teacher creation returned no data.");
      return data;
    },
    recordColumns: {
      subjectKind: "staff",
      idOf: (created) => (created as { user_id?: string } | undefined)?.user_id ?? null,
      canKeep: permissions.has(PERMISSIONS.STAFF_RECORD_UPDATE),
      canCreateField: permissions.has(PERMISSIONS.RECORD_TEMPLATE_MANAGE),
    },
  };
}

/**
 * Import teachers (`/portal/admin/teachers/import`): the teachers' file import on the same page
 * layout as every other import (`ImportPage`), reached from Import data and the Teachers page.
 */
export default function TeachersImportPage() {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const spec = useTeacherImportSpec();
  const flow = useImportCsvFlow({
    spec,
    onImported: () => void queryClient.invalidateQueries({ queryKey: TEACHERS_KEY }),
  });

  return (
    <ImportPage
      title={t("adminPeople.teachers.importTitle")}
      intro={t("adminPeople.teachers.importIntro")}
      step={flow.step}
    >
      <Card as="section" aria-label={t("adminPeople.teachers.importTitle")}>
        <Card.Body>
          {flow.body}
          {flow.footer ? <div className="import-page__actions">{flow.footer}</div> : null}
        </Card.Body>
      </Card>
    </ImportPage>
  );
}
