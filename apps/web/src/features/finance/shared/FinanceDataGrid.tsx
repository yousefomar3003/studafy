import { DataGrid } from "@studafy/ui";

import "./finance-kit.css";

import type { DataGridProps } from "@studafy/ui";

/**
 * A finance list's table: `DataGrid` with the kit's density. Finance tables carry many columns
 * (number, student, family, two statuses, two amounts, two dates), so cells are a little tighter
 * than elsewhere, and a table still wider than its card scrolls sideways inside it with a shadow at
 * the edge that has more, instead of silently cutting the last column off on a laptop screen.
 *
 * A plain `Table` gets the same by sitting inside `<div className="finance-table">`.
 */
export function FinanceDataGrid<TRow>(props: DataGridProps<TRow>) {
  return (
    <div className="finance-table">
      <DataGrid {...props} />
    </div>
  );
}
