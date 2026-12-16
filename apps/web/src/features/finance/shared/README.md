# Finance kit

Every finance page is built from these pieces, so a finance officer finds the same things in the
same place on every page.

## Page layout

```tsx
<FinancePageHeader
  title={t("…title")}
  description={t("…intro")}            // one line: what the page is for
  helpTo={helpPath("fee-structure")}    // optional help center article
  badge={<StatusPill … />}              // optional status beside the title
  links={[{ label: t("…history"), to: "/portal/finance/…" }]}
  actions={<PrintButton />}             // ready-made buttons
  moreActions={[{ label: t("…cancel"), danger: true, onClick: … }]}
  primaryAction={{ label: t("finance.actions.recordPayment"), to: "…" }}
/>
<FinanceToolbar actions={<ExportExcelButton … />}>
  {/* filters: search, selects, dates */}
</FinanceToolbar>
<DataGrid … />
<FinancePager range={…} hasPrevious={…} hasNext={…} onPrevious={…} onNext={…} />
```

Header order, start to end (mirrored in Arabic): links, other actions, More, then the primary action
last. On a narrow screen the actions wrap under the title. Pages never draw their own back link:
`backTo` only points the shell's Back link.

## Button rules

| Kind        | Style                      | Use for                                                     |
| ----------- | -------------------------- | ----------------------------------------------------------- |
| Primary     | `primaryAction` (filled)   | The page's main create/record action. At most one per page. |
| Secondary   | `secondaryActions`/buttons | Any other action: print, export, test a connection.         |
| Tertiary    | `links` (text)             | Going to a related page: history, settings.                 |
| Destructive | `danger: true` / `danger`  | Cancel, delete, reverse, waive, undo.                       |

- A destructive action always opens a confirm dialog (or a form) first; its confirm button is
  `variant="danger"` too.
- A list's actions (Export to Excel, then Print) sit in its `FinanceToolbar`, after the filters. A
  single document's (an invoice's Print) sit in the page header.
- Rarely used actions go behind `moreActions` instead of crowding the header.
- Inside a form, the submit button is primary and the form's other buttons secondary or tertiary.

## Wording

Use the shared keys under `finance.actions.*` for the same action everywhere, in both languages:
"Record a payment", "Export to Excel", "Print", "Undo", "More". Add a key there before inventing a
page-specific one for an action another page already has.

## Money

`useMoney()` (or `formatMoney` / `formatMinorMoney` outside components) is the one money format:
grouped Western digits, the currency's own decimals and the ISO code after the number,
"3,400.000 JOD", isolated left to right in Arabic so it never reads "JOD 3,400.000".
