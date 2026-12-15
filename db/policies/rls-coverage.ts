export const RLS_COVERAGE_BUDGET_MS = 100;
export const RLS_COVERAGE_MEASUREMENT_COUNT = 20;
export const RLS_COVERAGE_WARMUP_COUNT = 5;

export interface CatalogClient {
  unsafe(
    query: string,
    parameters?: unknown[],
    options?: { prepare?: boolean },
  ): PromiseLike<unknown>;
}

export interface RlsCoverageViolation {
  ruleCode: string;
  schemaName: string;
  tableName: string;
  columnName: string | null;
  catalogState: string;
  remediation: string;
  diagnosticSql: string | null;
  explainPlan?: string;
}

export interface RlsCoverageReport {
  compliant: boolean;
  measurementCount: number;
  warmupCount: number;
  elapsedMs: number;
  budgetMs: number;
  appRelations: number;
  tenantRelations: number;
  violations: RlsCoverageViolation[];
}

interface CatalogRow {
  rule_code: string;
  schema_name: string;
  table_name: string;
  column_name: string | null;
  catalog_state: string;
  remediation: string;
  diagnostic_sql: string | null;
  app_relations: number;
  tenant_relations: number;
}

interface ExplainRow {
  "QUERY PLAN": {
    "Planning Time": number;
    "Execution Time": number;
  }[];
}

// One read-only catalog statement produces the complete compliance result; the performance harness
// wraps that same statement in EXPLAIN ANALYZE. pg_index/pg_attribute attnums are used for index/FK
// structure rather than parsing human-readable definitions; pg_indexes and pg_policies provide those
// definitions and policy metadata for the diagnostic report.
export const RLS_COVERAGE_QUERY = String.raw`
WITH
approved_globals(table_name) AS (
  VALUES
    ('billing_events'),
    ('countries'),
    ('currencies'),
    ('plan_prices'),
    ('plans'),
    ('platform_settings'),
    ('schools'),
    -- Boundary rejections raised before authentication (ST-067). Global by construction: the
    -- requests it records never established a tenant, so there is no school_id to isolate by.
    -- See db/migrations/000028_create_security_events_table.sql for the full rationale.
    ('security_events'),
    -- SES delivery feedback (R-08). Global by construction: SNS webhook notifications arrive before
    -- any tenant context exists, and an address suppression is a property of the address, not of any
    -- one school. See db/migrations/000077_create_email_channel_tables.sql for the full rationale.
    ('email_events'),
    ('email_suppressions'),
    -- "Talk to us" sales inquiries. Global by construction: a prospective school writes one before
    -- it exists as a tenant. Reachable by studafy_admin only; see
    -- db/migrations/000125_create_sales_inquiries.sql.
    ('sales_inquiries'),
    -- School sign-up applications. Global by construction: an application exists before its school
    -- does; the school an approval provisions is provisioned_school_id, deliberately not
    -- school_id. Reachable by studafy_admin only; see db/migrations/000139 and 000142.
    ('school_applications'),
    -- Paid-feature catalog and tier contents (000161). Global for the same reason as plans and
    -- plan_prices: the platform sells the same features and tiers to every school. Read-only to
    -- studafy_app; written by the super admin and the boot-time feature sync as studafy_admin.
    ('features'),
    ('plan_features'),
    -- License pricing and invoice numbering (000165): the platform's price list and its gapless
    -- invoice number sequence, the same for every school. Reachable by studafy_admin only; the
    -- numbering function is SECURITY DEFINER.
    ('license_price_settings'),
    ('license_price_brackets'),
    ('license_invoice_counters'),
    -- Studafy-wide banners (000214): one row is shown in every school, so there is no school_id
    -- to isolate by. Reachable by studafy_admin only, like sales_inquiries.
    ('platform_announcements'),
    -- Student AI programme settings (000234): the platform-wide versions of every price, tier and
    -- rule, the same for every school (a school's own values are the tenant table
    -- ai_programme_school_overrides). Immutable rows written by studafy_admin; read-only to
    -- studafy_app, like plans and plan_prices.
    ('ai_programme_versions'),
    ('ai_programme_version_prices'),
    ('ai_programme_version_tiers')
),
approved_flexible_columns(table_name, column_name) AS (
  VALUES
    ('audit_logs', 'new_values'),
    ('audit_logs', 'old_values'),
    -- 000165: the license pricing calculator's full result, kept so the school sees exactly the offer
    -- it was sent. What is owed is relational (license_invoice_lines).
    ('license_quotes', 'breakdown'),
    -- 000221: a custom payment plan's proposed instalments, as offered on the quote. What is owed is
    -- relational (license_invoice_instalments).
    ('license_quotes', 'payment_schedule'),
    -- 000233: the school's proposed custom payments (dates and shares) on its request, a proposal
    -- the super admin prices into the quote. What is owed is relational
    -- (license_invoice_instalments).
    ('license_change_requests', 'payment_proposal'),
    ('billing_events', 'payload'),
    ('fee_schedule_cache', 'erpnext_payload'),
    ('fee_structure_cache', 'erpnext_payload'),
    ('finance_sync_outbox', 'payload'),
    ('invoice_cache', 'erpnext_payload'),
    ('notifications', 'metadata'),
    ('outbox_events', 'payload'),
    ('payment_cache', 'erpnext_payload'),
    ('expense_cache', 'erpnext_payload'),
    ('award_cache', 'erpnext_payload'),
    ('scholarship_discount_cache', 'erpnext_payload'),
    ('installment_cache', 'erpnext_payload'),
    ('finance_reconciliation_logs', 'unresolved_divergences'),
    -- ST-126 stores validated, report-specific ERPNext filter snapshots so a queued worker can
    -- reproduce the exact request. The stable relational fields (tenant, requester, type, format,
    -- status and object metadata) remain normalized and constrained.
    ('finance_report_jobs', 'parameters'),
    -- ST-046x mirrors ST-126: the audit export worker needs the validated filter snapshot a queued
    -- job must reproduce. The stable relational fields (tenant, requester, format, status and object
    -- metadata) remain normalized and constrained.
    ('audit_export_jobs', 'parameters'),
    -- R-08: the raw, externally-defined SES SNS event payload is audited verbatim in email_events.
    ('email_events', 'payload'),
    -- 000296: a payslip as it was computed and paid (its earnings, deductions, employer
    -- contributions and the month's one-off amounts), frozen once the run is approved so a later
    -- salary or rule change never alters it. The totals, run, person and salary version are
    -- relational columns; the salary itself is relational (payroll_salary_components).
    ('payroll_run_lines', 'adjustments'),
    ('payroll_run_lines', 'earnings'),
    ('payroll_run_lines', 'deductions'),
    ('payroll_run_lines', 'employer_contributions'),
    ('student_imports', 'errors'),
    ('student_imports', 'summary'),
    -- ST-299: a CSV's header row and the field -> header map it was staged with. The field set is
    -- closed and validated in packages/student-import; the headers are the school's own file.
    ('student_imports', 'source_headers'),
    ('student_imports', 'column_mapping'),
    ('student_import_mappings', 'column_mapping'),
    -- ST-299 staging: raw cells keyed by an arbitrary school-defined header, and the mapped record.
    ('student_import_rows', 'source'),
    ('student_import_rows', 'record'),
    -- 000275 staging: a structure import row's cells as uploaded and the values they resolved to,
    -- shown in the preview. The sheet, line, action, issue and outcome are relational columns.
    ('structure_import_rows', 'source'),
    ('structure_import_rows', 'parsed'),
    -- 000282 staging: a mark import's batch of saveMarks entries and the preview it showed (each
    -- student's old -> new marks, each cell's error). Short-lived; the section, subject, term,
    -- status and counts are relational columns.
    ('mark_imports', 'entries'),
    ('mark_imports', 'preview'),
    -- ST-268: an erasure's outcome is one entry per table it actually touched -- a variable-length,
    -- worker-produced audit detail (which tables, which columns, how many rows), not a relational
    -- fact with a fixed shape. The stable relational fields (tenant, subject, reason, status and
    -- timestamps) remain normalized and constrained.
    ('data_subject_requests', 'redacted_tables'),
    ('data_subject_requests', 'retained_tables'),
    -- ST-305: a verbatim snapshot of the data categories the consent disclosure listed when the user
    -- agreed -- write-once audit evidence of what was disclosed, never joined or filtered on. A new
    -- disclosure supersedes the row rather than editing it. The stable relational fields (tenant,
    -- user, disclosure version, provider and timestamps) remain normalized and constrained.
    ('ai_data_sharing_consents', 'data_categories'),
    -- Timetable week (000122): the school's teaching weekdays in display order. A closed set -- a CHECK
    -- holds it to 1..7 with 1..7 entries -- whose order is the payload, read whole with the settings
    -- row and never joined or filtered on, so a child table would add a join and an ordinal column to
    -- store what the array already guarantees.
    ('school_settings', 'school_days'),
    -- 000280: a dated copy of that same school week, written by the settings trigger when the week
    -- changes, so attendance can tell which weekdays were school days on a past date. Same closed
    -- set and CHECK as the column it copies, read whole per history row.
    ('attendance_settings_history', 'school_days'),
    -- 000174: the admin's share of a term per exam part, keyed by category kind. A small closed map
    -- whose keys the API validates against exam_structure (a CHECK holds it to an object), read whole
    -- with the settings row to set up subjects and never joined or filtered on.
    ('school_settings', 'exam_weights'),
    -- 000160: write-once snapshots taken when results are finalized or a certificate is issued --
    -- the full grading configuration a result was computed with, the computed breakdown, and the
    -- certificate exactly as rendered. They record what was true at that moment so later
    -- configuration edits cannot rewrite history; they are never joined or filtered on. Student,
    -- subject, finalization, status and the reported figures remain normalized, constrained columns.
    ('student_subject_results', 'config_snapshot'),
    ('student_subject_results', 'breakdown'),
    ('certificates', 'content'),
    -- 000207: a transcript exactly as issued -- every covered year and the cumulative figures,
    -- written once and never joined or filtered on. Student, serial, status and the covered
    -- finalizations (app.transcript_finalizations) remain normalized, constrained columns.
    ('transcripts', 'content'),
    -- 000170: a school-defined field's choice list (value + en/ar labels), in display order, read
    -- whole with the field and never joined or filtered on; the published copy is write-once.
    ('record_fields', 'options'),
    ('record_field_versions', 'options'),
    -- 000170: one answer to a school-defined field. Its shape is the field's type (text, number,
    -- date, choice list, yes/no), validated by apps/api/src/modules/records against that type;
    -- the subject, field, version and timestamps remain normalized, constrained columns. Sensitive
    -- answers are never here (value_ciphertext, ADR-019).
    ('record_answers', 'value'),
    -- 000255: an external exam component's allowed labels (A*, A, B...), best first. A closed,
    -- ordered list -- a CHECK holds it to 1..50 non-null entries -- read whole with the component
    -- and never joined or filtered on; the order is the payload, so a child table would add an
    -- ordinal column to store what the array already guarantees.
    ('external_exam_components', 'allowed_labels'),
    -- 000263: a points_total grade's IB Diploma rules -- counted subjects, the 25-cell TOK x EE
    -- matrix and the award conditions -- validated whole by the API through the grading engine
    -- (a CHECK holds it to an object, and to NULL for other formats), read with the program and
    -- never joined or filtered on. Edited as one unit; a child table per cell and rule would only
    -- scatter one setting.
    ('grade_programs', 'diploma_config'),
    -- 000263: the diploma outcome as finalized (total, points, TOK/EE/CAS used, failing
    -- conditions), a write-once snapshot like the subject breakdown (ADR-017); the total itself
    -- stays in the normalized result_value column.
    ('student_overall_results', 'diploma_result'),
    -- 000267: a Tawjihi equivalency rule set's weighted parts (exam subjects with their grade
    -- table, the diploma total, the GPA, an exam total, each with a conversion table or formula),
    -- validated whole by the API through the grading engine (a CHECK holds it to a 1-6 element
    -- array), read with the set and never joined or filtered on. Edited as one unit like
    -- diploma_config; a child table per part, grade and band would only scatter one setting.
    ('equivalency_rule_sets', 'parts'),
    -- 000288: the accounts and amounts of a school's posted opening Journal Entry, a write-once
    -- record of what was sent to ERPNext (which owns the ledger), validated by the API to balance
    -- and read whole with the entry, never joined or filtered on.
    ('ledger_opening_entries', 'lines'),
    -- 000291: a budget's optional monthly split, twelve amounts that are always read and written
    -- with their budget row and checked by the API to sum to the yearly amount.
    ('finance_budgets', 'monthly_amounts_minor'),
    -- 000293: how one bank's statement export lays out its columns, saved per bank account so the
    -- next upload is one click; read whole by the import screen, never joined or filtered on.
    ('bank_accounts', 'statement_mapping'),
    -- 000301: the government e-invoicing system's raw response, kept as received for the officer
    -- and for audit; the fields Studafy acts on (status, UUID, QR) are separate columns.
    ('einvoice_documents', 'response')
),
relations AS (
  SELECT
    c.oid,
    n.nspname AS schema_name,
    c.relname AS table_name,
    c.relkind,
    c.relispartition,
    c.relrowsecurity,
    c.relforcerowsecurity,
    c.relowner,
    school.attnum AS school_attnum,
    school.attnotnull AS school_not_null,
    school.atttypid AS school_type_oid,
    school.atttypmod AS school_typmod
  FROM pg_catalog.pg_class AS c
  JOIN pg_catalog.pg_namespace AS n ON n.oid = c.relnamespace
  LEFT JOIN pg_catalog.pg_attribute AS school
    ON school.attrelid = c.oid
   AND school.attname = 'school_id'
   AND school.attnum > 0
   AND NOT school.attisdropped
  WHERE n.nspname = 'app'
    AND c.relkind IN ('r', 'p')
),
tenant_relations AS (
  SELECT * FROM relations WHERE school_attnum IS NOT NULL
),
schools_key AS (
  SELECT c.oid, id.attnum, id.atttypid, id.atttypmod
  FROM pg_catalog.pg_class AS c
  JOIN pg_catalog.pg_namespace AS n ON n.oid = c.relnamespace
  JOIN pg_catalog.pg_attribute AS id
    ON id.attrelid = c.oid
   AND id.attname = 'id'
   AND id.attnum > 0
   AND NOT id.attisdropped
  WHERE n.nspname = 'app' AND c.relname = 'schools' AND c.relkind = 'r'
),
index_state AS (
  SELECT
    tenant.oid AS table_oid,
    tenant.table_name,
    index_catalog.indexrelid,
    index_catalog.indnkeyatts,
    index_catalog.indisvalid,
    index_catalog.indisready,
    index_catalog.indisunique,
    index_catalog.indisprimary,
    index_catalog.indpred,
    index_catalog.indexprs,
    (index_catalog.indkey::smallint[])[0] AS first_attnum,
    access_method.amname,
    index_relation.relname AS index_name
  FROM tenant_relations AS tenant
  JOIN pg_catalog.pg_index AS index_catalog ON index_catalog.indrelid = tenant.oid
  JOIN pg_catalog.pg_class AS index_relation ON index_relation.oid = index_catalog.indexrelid
  JOIN pg_catalog.pg_am AS access_method ON access_method.oid = index_relation.relam
),
violations AS (
  SELECT
    'UNCLASSIFIED_TABLE'::text AS rule_code,
    relation.schema_name,
    relation.table_name,
    NULL::text AS column_name,
    format('relkind=%s owner=%s', relation.relkind, pg_catalog.pg_get_userbyid(relation.relowner)) AS catalog_state,
    'Add a non-null school_id and tenant controls, or document and add this table to the approved global allowlist.'::text AS remediation,
    NULL::text AS diagnostic_sql
  FROM relations AS relation
  LEFT JOIN approved_globals AS approved ON approved.table_name = relation.table_name
  WHERE relation.school_attnum IS NULL
    AND approved.table_name IS NULL

  UNION ALL

  SELECT
    'GLOBAL_SCOPE_DRIFT', relation.schema_name, relation.table_name, 'school_id',
    'approved global table unexpectedly contains school_id',
    'Remove the global classification or redesign the table as a fully protected tenant relation.',
    NULL
  FROM relations AS relation
  JOIN approved_globals AS approved ON approved.table_name = relation.table_name
  WHERE relation.school_attnum IS NOT NULL

  UNION ALL

  SELECT
    'SCHOOL_ID_SHAPE', tenant.schema_name, tenant.table_name, 'school_id',
    format('type=%s not_null=%s',
      pg_catalog.format_type(tenant.school_type_oid, tenant.school_typmod), tenant.school_not_null),
    'Make school_id a non-null UUID matching app.schools(id).',
    NULL
  FROM tenant_relations AS tenant
  CROSS JOIN schools_key AS school
  WHERE NOT tenant.school_not_null
     OR tenant.school_type_oid <> school.atttypid
     OR tenant.school_typmod <> school.atttypmod

  UNION ALL

  SELECT
    'SCHOOL_FOREIGN_KEY', tenant.schema_name, tenant.table_name, 'school_id',
    'no validated single-column foreign key to app.schools(id)',
    'Add FOREIGN KEY (school_id) REFERENCES app.schools(id) with explicit update/delete behavior.',
    NULL
  FROM tenant_relations AS tenant
  CROSS JOIN schools_key AS school
  WHERE NOT EXISTS (
    SELECT 1
    FROM pg_catalog.pg_constraint AS constraint_catalog
    WHERE constraint_catalog.conrelid = tenant.oid
      AND constraint_catalog.contype = 'f'
      AND constraint_catalog.convalidated
      AND constraint_catalog.confrelid = school.oid
      AND constraint_catalog.conkey = ARRAY[tenant.school_attnum]::smallint[]
      AND constraint_catalog.confkey = ARRAY[school.attnum]::smallint[]
  )

  UNION ALL

  SELECT
    'RLS_ENABLED', tenant.schema_name, tenant.table_name, NULL,
    format('pg_class.relrowsecurity=%s pg_tables.rowsecurity=%s',
      tenant.relrowsecurity,
      coalesce((
        SELECT tables.rowsecurity::text
        FROM pg_catalog.pg_tables AS tables
        WHERE tables.schemaname = tenant.schema_name
          AND tables.tablename = tenant.table_name
      ), 'n/a')),
    'Run ALTER TABLE ... ENABLE ROW LEVEL SECURITY in a forward migration.',
    NULL
  FROM tenant_relations AS tenant
  WHERE NOT tenant.relrowsecurity

  UNION ALL

  SELECT
    'RLS_FORCED', tenant.schema_name, tenant.table_name, NULL,
    format('pg_class.relforcerowsecurity=%s', tenant.relforcerowsecurity),
    'Run ALTER TABLE ... FORCE ROW LEVEL SECURITY in a forward migration.',
    NULL
  FROM tenant_relations AS tenant
  WHERE NOT tenant.relforcerowsecurity

  UNION ALL

  SELECT
    'TENANT_OWNERSHIP_IMMUTABLE', tenant.schema_name, tenant.table_name, 'school_id',
    'no enabled BEFORE UPDATE OF school_id trigger using app.reject_tenant_school_id_mutation()',
    'Install the canonical tenant-ownership trigger in a forward migration.',
    format(
      'SELECT app.apply_tenant_ownership_immutability(%L::name, %L::name);',
      tenant.schema_name, tenant.table_name
    )
  FROM tenant_relations AS tenant
  WHERE NOT EXISTS (
    SELECT 1
    FROM pg_catalog.pg_trigger AS trigger_catalog
    JOIN pg_catalog.pg_proc AS trigger_function
      ON trigger_function.oid = trigger_catalog.tgfoid
    JOIN pg_catalog.pg_namespace AS function_schema
      ON function_schema.oid = trigger_function.pronamespace
    WHERE trigger_catalog.tgrelid = tenant.oid
      AND NOT trigger_catalog.tgisinternal
      AND trigger_catalog.tgenabled <> 'D'
      AND function_schema.nspname = 'app'
      AND trigger_function.proname = 'reject_tenant_school_id_mutation'
      AND trigger_function.pronargs = 0
      AND (trigger_catalog.tgtype & 1) = 1
      AND (trigger_catalog.tgtype & 2) = 2
      AND (trigger_catalog.tgtype & 16) = 16
      AND tenant.school_attnum = ANY(trigger_catalog.tgattr::smallint[])
  )

  UNION ALL

  SELECT
    'TENANT_POLICY', tenant.schema_name, tenant.table_name, 'school_id',
    coalesce((
      SELECT string_agg(
        format('%s permissive=%s command=%s roles=%s using=%s check=%s',
          policy_view.policyname,
          policy_view.permissive,
          policy_view.cmd,
          policy_view.roles,
          policy_view.qual,
          policy_view.with_check),
        '; ' ORDER BY policy_view.policyname
      )
      FROM pg_catalog.pg_policies AS policy_view
      WHERE policy_view.schemaname = tenant.schema_name
        AND policy_view.tablename = tenant.table_name
    ), 'no policies'),
    'Install the exact canonical FOR ALL TO PUBLIC tenant_isolation USING/WITH CHECK policy.',
    NULL
  FROM tenant_relations AS tenant
  WHERE NOT EXISTS (
    SELECT 1
    FROM pg_catalog.pg_policy AS policy_catalog
    WHERE policy_catalog.polrelid = tenant.oid
      AND policy_catalog.polname = 'tenant_isolation'
      AND policy_catalog.polcmd = '*'
      AND policy_catalog.polpermissive
      AND policy_catalog.polroles = ARRAY[0::oid]
      AND pg_catalog.translate(
        pg_catalog.replace(pg_catalog.pg_get_expr(policy_catalog.polqual, policy_catalog.polrelid), '::text', ''),
        E' \n\t\r()', ''
      ) = 'school_id=current_setting''app.school_id''::uuid'
      AND pg_catalog.translate(
        pg_catalog.replace(pg_catalog.pg_get_expr(policy_catalog.polwithcheck, policy_catalog.polrelid), '::text', ''),
        E' \n\t\r()', ''
      ) = 'school_id=current_setting''app.school_id''::uuid'
  )

  UNION ALL

  SELECT
    'PERMISSIVE_POLICY_BYPASS', tenant.schema_name, tenant.table_name, NULL,
    format('additional permissive policy=%s definition=%s', policy_catalog.polname,
      pg_catalog.pg_get_expr(policy_catalog.polqual, policy_catalog.polrelid)),
    'Make the additional policy restrictive or remove it; permissive policies combine with OR.',
    NULL
  FROM tenant_relations AS tenant
  JOIN pg_catalog.pg_policy AS policy_catalog ON policy_catalog.polrelid = tenant.oid
  WHERE policy_catalog.polpermissive
    AND policy_catalog.polname <> 'tenant_isolation'
    AND NOT (
      tenant.schema_name = 'app'
      AND tenant.table_name = 'invitations'
      AND policy_catalog.polname = 'invitation_token_verification'
      AND policy_catalog.polcmd = 'r'
      -- studafy_admin, plus studafy_system since QA-015; never PUBLIC or the runtime role.
      AND policy_catalog.polroles <@ ARRAY(
        SELECT role_catalog.oid
        FROM pg_catalog.pg_roles AS role_catalog
        WHERE role_catalog.rolname IN ('studafy_admin', 'studafy_system')
      )
      AND policy_catalog.polwithcheck IS NULL
      AND pg_catalog.translate(
        pg_catalog.replace(
          pg_catalog.pg_get_expr(policy_catalog.polqual, policy_catalog.polrelid),
          '::text',
          ''
        ),
        E' \n\t\r()',
        ''
      ) = 'token_hash=decodeNULLIFcurrent_setting''app.invitation_token_hash'',true,'''',''hex'''
    )
    -- The returning-user OAuth login seam (ST-079, migration 000034) reads the globally unique
    -- (provider, subject) pair before any tenant is known, via a SECURITY DEFINER resolver scoped to
    -- the pair placed in transaction-local GUCs. Same shape as the invitation carve-out above: a
    -- SELECT-only policy for studafy_admin with no WITH CHECK, so it cannot widen any mutation path.
    AND NOT (
      tenant.schema_name = 'app'
      AND tenant.table_name = 'oauth_identities'
      AND policy_catalog.polname = 'oauth_identity_login_lookup'
      AND policy_catalog.polcmd = 'r'
      -- studafy_admin, plus studafy_system since QA-015; never PUBLIC or the runtime role.
      AND policy_catalog.polroles <@ ARRAY(
        SELECT role_catalog.oid
        FROM pg_catalog.pg_roles AS role_catalog
        WHERE role_catalog.rolname IN ('studafy_admin', 'studafy_system')
      )
      AND policy_catalog.polwithcheck IS NULL
      AND pg_catalog.translate(
        pg_catalog.replace(
          pg_catalog.pg_get_expr(policy_catalog.polqual, policy_catalog.polrelid),
          '::text',
          ''
        ),
        E' \n\t\r()',
        ''
      ) = 'provider=NULLIFcurrent_setting''app.oauth_login_provider'',true,''''ANDsubject=NULLIFcurrent_setting''app.oauth_login_subject'',true,'''''
    )
    -- The email feedback seam (QA-014, migration 000240) resolves a Resend message id to the
    -- schools holding deliveries for it, before any tenant is known. Same shape as the carve-outs
    -- here: SELECT-only, studafy_admin only, no WITH CHECK, scoped to one transaction-local GUC.
    AND NOT (
      tenant.schema_name = 'app'
      AND tenant.table_name = 'email_deliveries'
      AND policy_catalog.polname = 'email_delivery_message_lookup'
      AND policy_catalog.polcmd = 'r'
      -- studafy_admin, plus studafy_system since QA-015; never PUBLIC or the runtime role.
      AND policy_catalog.polroles <@ ARRAY(
        SELECT role_catalog.oid
        FROM pg_catalog.pg_roles AS role_catalog
        WHERE role_catalog.rolname IN ('studafy_admin', 'studafy_system')
      )
      AND policy_catalog.polwithcheck IS NULL
      AND pg_catalog.translate(
        pg_catalog.replace(
          pg_catalog.pg_get_expr(policy_catalog.polqual, policy_catalog.polrelid),
          '::text',
          ''
        ),
        E' \n\t\r()',
        ''
      ) = 'message_id=NULLIFcurrent_setting''app.email_delivery_message'',true,'''''
    )
    -- The public account-deletion request seam (ST-302, migration 000115) resolves an email address
    -- to its accounts across schools before any tenant is known. Same shape as the two carve-outs
    -- above: SELECT-only, studafy_admin only, no WITH CHECK, scoped to one transaction-local GUC.
    AND NOT (
      tenant.schema_name = 'app'
      AND tenant.table_name = 'users'
      AND policy_catalog.polname = 'user_deletion_request_lookup'
      AND policy_catalog.polcmd = 'r'
      -- studafy_admin, plus studafy_system since QA-015; never PUBLIC or the runtime role.
      AND policy_catalog.polroles <@ ARRAY(
        SELECT role_catalog.oid
        FROM pg_catalog.pg_roles AS role_catalog
        WHERE role_catalog.rolname IN ('studafy_admin', 'studafy_system')
      )
      AND policy_catalog.polwithcheck IS NULL
      AND pg_catalog.translate(
        pg_catalog.replace(
          pg_catalog.pg_get_expr(policy_catalog.polqual, policy_catalog.polrelid),
          '::text',
          ''
        ),
        E' \n\t\r()',
        ''
      ) = 'normalized_email=NULLIFcurrent_setting''app.deletion_request_email'',true,'''''
    )
    -- The public setup-reminder unsubscribe link (migration 000274) resolves its token to a school
    -- and person before any tenant is known. Same shape as the carve-outs above: SELECT-only,
    -- studafy_admin/studafy_system only, no WITH CHECK, scoped to one transaction-local GUC.
    AND NOT (
      tenant.schema_name = 'app'
      AND tenant.table_name = 'setup_reminders'
      AND policy_catalog.polname = 'setup_reminders_token_lookup'
      AND policy_catalog.polcmd = 'r'
      AND policy_catalog.polroles <@ ARRAY(
        SELECT role_catalog.oid
        FROM pg_catalog.pg_roles AS role_catalog
        WHERE role_catalog.rolname IN ('studafy_admin', 'studafy_system')
      )
      AND policy_catalog.polwithcheck IS NULL
      AND pg_catalog.translate(
        pg_catalog.replace(
          pg_catalog.pg_get_expr(policy_catalog.polqual, policy_catalog.polrelid),
          '::text',
          ''
        ),
        E' \n\t\r()',
        ''
      ) = 'unsubscribe_token=NULLIFcurrent_setting''app.setup_reminder_token'',true,'''''
    )

  UNION ALL

  SELECT
    'SCHOOL_LEADING_INDEX', tenant.schema_name, tenant.table_name, 'school_id',
    coalesce((
      SELECT string_agg(indexes.indexdef, '; ' ORDER BY indexes.indexname)
      FROM pg_catalog.pg_indexes AS indexes
      WHERE indexes.schemaname = tenant.schema_name
        AND indexes.tablename = tenant.table_name
    ), 'no indexes'),
    'Add a valid B-tree index whose first key column is school_id; specialized indexes do not satisfy the RLS path.',
    format(
      'EXPLAIN (COSTS OFF) SELECT 1 FROM %I.%I WHERE school_id = ''00000000-0000-4000-8000-000000000001''::uuid;',
      tenant.schema_name, tenant.table_name
    )
  FROM tenant_relations AS tenant
  WHERE NOT EXISTS (
    SELECT 1
    FROM index_state AS state
    WHERE state.table_oid = tenant.oid
      AND state.indisvalid
      AND state.indisready
      AND state.indnkeyatts > 0
      AND state.indexprs IS NULL
      AND state.amname = 'btree'
      AND state.first_attnum = tenant.school_attnum
  )

  UNION ALL

  SELECT
    'REDUNDANT_SCHOOL_INDEX', tenant.schema_name, tenant.table_name, 'school_id',
    format('redundant=%s', pg_catalog.pg_get_indexdef(single_index.indexrelid)),
    'Drop the plain single-column school_id index; an existing composite B-tree already covers the same prefix.',
    NULL
  FROM tenant_relations AS tenant
  JOIN index_state AS single_index
    ON single_index.table_oid = tenant.oid
   AND single_index.indisvalid
   AND single_index.indisready
   AND single_index.amname = 'btree'
   AND single_index.first_attnum = tenant.school_attnum
   AND single_index.indnkeyatts = 1
   AND NOT single_index.indisunique
   AND NOT single_index.indisprimary
   AND single_index.indpred IS NULL
   AND single_index.indexprs IS NULL
   AND NOT EXISTS (
     SELECT 1 FROM pg_catalog.pg_constraint AS backing_constraint
     WHERE backing_constraint.conindid = single_index.indexrelid
   )
  WHERE EXISTS (
    SELECT 1
    FROM index_state AS composite_index
    WHERE composite_index.table_oid = tenant.oid
      AND composite_index.indisvalid
      AND composite_index.indisready
      AND composite_index.amname = 'btree'
      AND composite_index.first_attnum = tenant.school_attnum
      AND composite_index.indnkeyatts > 1
  )

  UNION ALL

  SELECT
    'TENANT_COMPOSITE_FOREIGN_KEY', child.schema_name, child.table_name, NULL,
    format('parent=%I.%I constraint=%s definition=%s validated=%s',
      parent.schema_name, parent.table_name, constraint_catalog.conname,
      pg_catalog.pg_get_constraintdef(constraint_catalog.oid), constraint_catalog.convalidated),
    'Replace the relationship with a validated composite foreign key containing school_id on both sides in the same key position.',
    NULL
  FROM pg_catalog.pg_constraint AS constraint_catalog
  JOIN tenant_relations AS child ON child.oid = constraint_catalog.conrelid
  JOIN tenant_relations AS parent ON parent.oid = constraint_catalog.confrelid
  WHERE constraint_catalog.contype = 'f'
    AND (
      NOT constraint_catalog.convalidated
      OR NOT constraint_catalog.conkey @> ARRAY[child.school_attnum]::smallint[]
      OR NOT constraint_catalog.confkey @> ARRAY[parent.school_attnum]::smallint[]
      OR pg_catalog.array_position(constraint_catalog.conkey, child.school_attnum)
         <> pg_catalog.array_position(constraint_catalog.confkey, parent.school_attnum)
    )

  UNION ALL

  SELECT
    'UNAPPROVED_FLEXIBLE_COLUMN', relation.schema_name, relation.table_name, attribute.attname,
    format('type=%s', pg_catalog.format_type(attribute.atttypid, attribute.atttypmod)),
    'Normalize relational values into constrained rows, or document and explicitly approve a genuinely flexible/external payload.',
    NULL
  FROM relations AS relation
  JOIN pg_catalog.pg_attribute AS attribute
    ON attribute.attrelid = relation.oid
   AND attribute.attnum > 0
   AND NOT attribute.attisdropped
  JOIN pg_catalog.pg_type AS type_catalog ON type_catalog.oid = attribute.atttypid
  LEFT JOIN approved_flexible_columns AS approved
    ON approved.table_name = relation.table_name
   AND approved.column_name = attribute.attname
  WHERE NOT relation.relispartition
    AND (type_catalog.typname IN ('json', 'jsonb') OR type_catalog.typcategory = 'A')
    AND approved.table_name IS NULL
),
stats AS (
  SELECT
    (SELECT count(*)::integer FROM relations) AS app_relations,
    (SELECT count(*)::integer FROM tenant_relations) AS tenant_relations
),
report_rows AS (
  SELECT
    violation.rule_code,
    violation.schema_name,
    violation.table_name,
    violation.column_name,
    violation.catalog_state,
    violation.remediation,
    violation.diagnostic_sql,
    stats.app_relations,
    stats.tenant_relations
  FROM violations AS violation
  CROSS JOIN stats

  UNION ALL

  SELECT
    '__SUMMARY__', 'app', '', NULL, '', '', NULL,
    stats.app_relations, stats.tenant_relations
  FROM stats
)
SELECT *
FROM report_rows
ORDER BY (rule_code = '__SUMMARY__') DESC, rule_code, schema_name, table_name, column_name NULLS FIRST;
`;

const RLS_COVERAGE_EXPLAIN_QUERY = `EXPLAIN (ANALYZE, TIMING OFF, FORMAT JSON) ${RLS_COVERAGE_QUERY}`;

const RLS_COVERAGE_ANALYZE_CATALOGS =
  "ANALYZE pg_catalog.pg_class, pg_catalog.pg_attribute, pg_catalog.pg_constraint, " +
  "pg_catalog.pg_namespace, pg_catalog.pg_index, pg_catalog.pg_policy, pg_catalog.pg_proc, " +
  "pg_catalog.pg_trigger, pg_catalog.pg_type, pg_catalog.pg_am";

function roundMilliseconds(value: number): number {
  return Math.round(value * 100) / 100;
}

function percentile(values: number[], percentileValue: number): number {
  const sorted = [...values].sort((left, right) => left - right);
  return sorted[Math.ceil(sorted.length * percentileValue) - 1]!;
}

function serverDuration(result: unknown): number {
  const plan = (result as ExplainRow[])[0]?.["QUERY PLAN"]?.[0];
  const duration =
    (plan?.["Planning Time"] ?? Number.NaN) + (plan?.["Execution Time"] ?? Number.NaN);
  if (!Number.isFinite(duration)) {
    throw new Error("RLS coverage EXPLAIN did not return planning and execution timing");
  }
  return duration;
}

export async function auditRlsCoverage(
  client: CatalogClient,
  budgetMs = RLS_COVERAGE_BUDGET_MS,
): Promise<RlsCoverageReport> {
  await client.unsafe("SELECT 1");
  // A database migrated moments ago (every CI run) still carries its template's catalog statistics:
  // pg_constraint reads as ~100 rows when it holds thousands, so the planner nests loops over every
  // tenant relation and foreign key, and the timing below measures that stale estimate (3x slower)
  // rather than the catalog's size. Refresh the statistics of the catalogs this audit reads first.
  // The budget itself is unchanged. A role that may not analyze a catalog gets a WARNING, not an
  // error, and the audit then runs on whatever statistics it has.
  await client.unsafe(RLS_COVERAGE_ANALYZE_CATALOGS);
  // EXPLAIN ANALYZE reports PostgreSQL's own planning plus execution time. Measuring that server-side
  // duration keeps the CI budget focused on catalog work instead of host scheduler/network jitter.
  for (let iteration = 0; iteration < RLS_COVERAGE_WARMUP_COUNT; iteration += 1) {
    await client.unsafe(RLS_COVERAGE_EXPLAIN_QUERY, [], { prepare: true });
  }
  const samples: number[] = [];
  for (let iteration = 0; iteration < RLS_COVERAGE_MEASUREMENT_COUNT; iteration += 1) {
    const result = await client.unsafe(RLS_COVERAGE_EXPLAIN_QUERY, [], { prepare: true });
    samples.push(serverDuration(result));
  }
  const elapsedMs = percentile(samples, 0.95);
  const rows = (await client.unsafe(RLS_COVERAGE_QUERY, [], { prepare: true })) as CatalogRow[];
  const summary = rows.find((row) => row.rule_code === "__SUMMARY__");
  if (!summary) throw new Error("RLS coverage query did not return its summary row");

  const violations: RlsCoverageViolation[] = rows
    .filter((row) => row.rule_code !== "__SUMMARY__")
    .map((row) => ({
      ruleCode: row.rule_code,
      schemaName: row.schema_name,
      tableName: row.table_name,
      columnName: row.column_name,
      catalogState: row.catalog_state,
      remediation: row.remediation,
      diagnosticSql: row.diagnostic_sql,
    }));

  for (const violation of violations) {
    if (violation.ruleCode !== "SCHOOL_LEADING_INDEX" || !violation.diagnosticSql) continue;
    try {
      const plan = (await client.unsafe(violation.diagnosticSql)) as Record<string, unknown>[];
      violation.explainPlan = plan
        .map((row) => String(Object.values(row)[0] ?? ""))
        .filter(Boolean)
        .join("\n");
    } catch (error) {
      violation.explainPlan = `EXPLAIN unavailable: ${error instanceof Error ? error.message : "unknown error"}`;
    }
  }

  if (elapsedMs >= budgetMs) {
    violations.push({
      ruleCode: "PERFORMANCE_BUDGET",
      schemaName: "app",
      tableName: "",
      columnName: null,
      catalogState:
        `server-reported catalog audit p95 was ${roundMilliseconds(elapsedMs)}ms across ` +
        `${RLS_COVERAGE_MEASUREMENT_COUNT} measurements after ` +
        `${RLS_COVERAGE_WARMUP_COUNT} warmups; budget is < ${budgetMs}ms`,
      remediation:
        "Inspect query plans and catalog growth; keep the compliance audit below its CI budget.",
      diagnosticSql: null,
    });
  }

  return {
    compliant: violations.length === 0,
    measurementCount: RLS_COVERAGE_MEASUREMENT_COUNT,
    warmupCount: RLS_COVERAGE_WARMUP_COUNT,
    elapsedMs,
    budgetMs,
    appRelations: Number(summary.app_relations),
    tenantRelations: Number(summary.tenant_relations),
    violations,
  };
}

export function formatRlsCoverageReport(report: RlsCoverageReport): string {
  const elapsed = roundMilliseconds(report.elapsedMs);
  if (report.compliant) {
    return (
      `RLS policy coverage PASS: ${report.tenantRelations}/${report.appRelations} app relations are tenant-scoped; ` +
      `server-reported catalog audit p95 ${elapsed}ms across ${report.measurementCount} measurements ` +
      `after ${report.warmupCount} warmups (< ${report.budgetMs}ms).`
    );
  }

  const details = report.violations.map((violation, index) => {
    const relation = violation.tableName
      ? `${violation.schemaName}.${violation.tableName}${violation.columnName ? `.${violation.columnName}` : ""}`
      : violation.schemaName;
    const lines = [
      `${index + 1}. [${violation.ruleCode}] ${relation}`,
      `   Catalog: ${violation.catalogState}`,
      `   Fix: ${violation.remediation}`,
    ];
    if (violation.diagnosticSql) lines.push(`   Diagnostic: ${violation.diagnosticSql}`);
    if (violation.explainPlan) lines.push(`   EXPLAIN hazard:\n${violation.explainPlan}`);
    return lines.join("\n");
  });

  return [
    `RLS policy coverage FAIL: ${report.violations.length} violation(s); ` +
      `${report.tenantRelations}/${report.appRelations} tenant relations; server-reported catalog audit p95 ` +
      `${elapsed}ms across ${report.measurementCount} measurements after ${report.warmupCount} warmups.`,
    ...details,
  ].join("\n");
}
