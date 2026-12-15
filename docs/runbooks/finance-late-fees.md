# Late fees

A school can charge a late fee on invoices and payment-plan instalments still owed after their due
date. It is per school and **off by default**.

| Piece                                            | Where                                                                                            |
| ------------------------------------------------ | ------------------------------------------------------------------------------------------------ |
| Settings, exclusions, charges                    | `db/migrations/000300_late_fees.sql`                                                             |
| The decision (shared by the job and the preview) | `packages/billing/src/late-fees.ts` (`planLateFees`)                                             |
| Nightly job (01:30 UTC)                          | `apps/workers/src/queues/billing/late-fees.ts`, job `run-late-fees`                              |
| Settings, exclusions, preview, report, waiver    | `apps/api/src/modules/finance/late-fees/`                                                        |
| ERPNext item                                     | Fee Category / Item `Late fee` (`ensure_late_fee_category` in `infra/erpnext/seed/provision.py`) |
| Screens                                          | `/portal/finance/settings/late-fees`, `/portal/finance/late-fees`                                |

## The rule

- **Amount**: a fixed amount, or a percentage of what the late invoice (or instalment) still owes,
  rounded half up to the currency's minor unit. Only invoices in the rule's currency are charged.
- **Grace days**: the first charge is on due date + grace + 1.
- **Recurrence**: `once` per late item, or `monthly` (again on each monthly anniversary of the first
  charge day while still owed). Turning late fees on never back-charges months already past. Only
  the current period is charged.
- **Cap per invoice**: the most one invoice is charged in late fees in total. Waived fees do not
  count. The last charge is reduced to fit.
- **Exclusions**: students, or whole families (every child linked to the family).
- A late fee's own invoice is never charged a late fee.

Every officer-facing number comes from `planLateFees`. "Tonight's charges" on the late fees page is
exactly what the job will do.

## What a charge is

Each charge is a separate, submitted ERPNext Sales Invoice to the student's own Customer:

- one line, item `Late fee`, named "Late fee / غرامة تأخير";
- posted and due on the day it is charged;
- remarks naming the late invoice and period.

From then on it is an ordinary invoice. The webhook projects it, notifies the parents, queues it
for e-invoicing, and it counts in balances and the overdue list. No VAT is added. Penalties are
generally outside the scope of VAT; confirm per school with its tax adviser.

**Never twice.** The idempotency key is a UUID v5 of school + late item + period. It is the unique
key of `app.late_fee_charges` and the invoice's `custom_studafy_idempotency_key` in ERPNext (unique
there too). A charge runs under an advisory lock. An invoice that an interrupted attempt created is
found by its key and adopted.

## Waiving

Finance (`billing:update`) waives a charge with a reason (at least 3 characters). Studafy raises an
ERPNext credit note (a Sales Invoice return, `update_outstanding_for_self = 0`) against the late fee
invoice for what it still owes. The charge becomes `waived` with the reason, who did it and the
credit note. It is audited, and it is never charged again for that period. Waiving is refused
(409) for a late fee already paid. Refund it instead. It is a credit note and not a cancellation,
because an e-invoiced invoice can only be reversed by a credit note.

## Operator steps

1. Run `provision.py setup` on each school site (it is idempotent). This creates the `Late fee`
   category and item. The job also creates them on first use.
2. Map the `Late fee` item to an income account in ERPNext if the school wants late fees outside
   the default income account.
3. A school admin sets the rule in Finance › Settings › Late fees and turns it on. Finance adds
   exclusions.
4. The schedulers (`billing-late-fees-daily`, `billing-einvoice-submissions`) register when the
   workers start; nothing to deploy separately.

## Checking a run

The worker logs `late fees run complete` with `charged`, `alreadyCharged`, `skipped` and `failed`.
A failed charge is retried the next night under the same key.

```sql
SELECT status, count(*), sum(amount_minor) FROM app.late_fee_charges
WHERE school_id = '<school>' AND charged_on = app.school_today() GROUP BY 1;
```

## End-to-end proof (local, 2026-12-15)

Against the local ERPNext site `studafy.erpnext.localhost` and a copy of the database, all records
prefixed `E-TEST`:

- **Charging.** A JOD 250 tuition invoice, due 2026-10-15, was charged a fixed 7.500 JOD with 3
  grace days. The job ran twice: the first run charged 1, the second charged 0. ERPNext held
  exactly one invoice with the key (item "Late fee / غرامة تأخير", 7.5).
- **Waiving.** The waiver raised a return. The late fee invoice went to "Credit Note Issued" with
  0 outstanding, and a second waiver was refused with 409.
- **E-invoicing.** The tuition invoice, the late fee and the credit note were built and checked
  (dry run, no validation problems), then accepted by a mocked JoFotara, which stored the UUID and
  QR.
