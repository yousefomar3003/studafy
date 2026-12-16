// eslint-disable-next-line import-x/no-unresolved -- "bun:test" is a virtual Bun built-in with no resolvable file path
import { describe, expect, test } from "bun:test";

import {
  bankTransferTable,
  payrollReference,
  registerTable,
  socialSecurityRows,
  socialSecurityTable,
} from "./exports";
import { makeRun, OMAR } from "./fixtures";

const t = (key: string) => key.replace("payroll.excel.", "");

describe("payroll Excel files", () => {
  test("the register has one row per person and a total row", () => {
    const { rows, truncated } = registerTable(makeRun(), t);
    expect(truncated).toBe(false);
    expect(rows[0]?.slice(0, 7)).toEqual([
      "employeeNumber",
      "name",
      "daysPaid",
      "basic",
      "allowances",
      "additions",
      "gross",
    ]);
    // Rania: basic 750, housing 225, bonus 150; social security 73.125.
    expect(rows[1]).toEqual([
      "E-001",
      "Rania Haddad",
      30,
      750,
      225,
      150,
      1125,
      73.125,
      0,
      0,
      73.125,
      1051.875,
      138.938,
      "Arab Bank",
      "JO94CBJO0010000000000131000302",
    ]);
    // Omar: income tax and the absence are split out.
    expect(rows[2]?.slice(7, 12)).toEqual([30, 2.5, 10, 42.5, 357.5]);
    expect(rows[3]?.[0]).toBe("total");
    expect(rows[3]?.[11]).toBe(1409.375);
  });

  test("the bank file lists name, IBAN, bank, amount and the reference", () => {
    const { rows } = bankTransferTable(makeRun({ payment_reference: "NOV-SALARIES" }), t);
    expect(rows[0]).toEqual([
      "name",
      "iban",
      "bank",
      "amount",
      "currency",
      "reference",
      "employeeNumber",
    ]);
    expect(rows[1]).toEqual([
      "Rania Haddad",
      "JO94CBJO0010000000000131000302",
      "Arab Bank",
      1051.875,
      "JOD",
      "NOV-SALARIES",
      "E-001",
    ]);
    expect(rows).toHaveLength(3);
  });

  test("nobody with nothing to pay is in the bank file", () => {
    const run = makeRun({ lines: [{ ...OMAR, net_minor: 0 }] });
    expect(bankTransferTable(run, t).rows).toHaveLength(1);
  });

  test("the reference defaults to PAYROLL-YYYY-MM", () => {
    expect(payrollReference(makeRun())).toBe("PAYROLL-2026-11");
  });

  test("the social security report pairs both shares on the insurable salary", () => {
    const rows = socialSecurityRows(makeRun());
    expect(
      rows.map((row) => [row.line.employee_number, row.base, row.employee, row.employer]),
    ).toEqual([
      ["E-001", 975_000, 73_125, 138_938],
      ["E-002", 400_000, 30_000, 57_000],
    ]);
    const sheet = socialSecurityTable(makeRun(), t).rows;
    expect(sheet[1]).toEqual([
      "E-001",
      "Rania Haddad",
      "JO",
      "Social Security",
      975,
      73.125,
      138.938,
      212.063,
    ]);
    expect(sheet.at(-1)).toEqual(["total", "", "", "", "", 103.125, 195.938, 299.063]);
    // In Arabic the scheme is named in Arabic, as on the payslip.
    expect(socialSecurityTable(makeRun(), t, "ar").rows[1]?.[3]).toBe("payroll.presetNames.jo_ssc");
  });
});
