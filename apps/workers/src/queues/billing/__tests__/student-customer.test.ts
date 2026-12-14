// eslint-disable-next-line import-x/no-unresolved -- "bun:test" is a virtual Bun built-in with no resolvable file path
import { describe, expect, test } from "bun:test";

import { ErpNextError } from "../erpnext-client";
import { ensureStudentCustomer, studentCustomerMarker } from "../student-customer";

import type { ErpNextClient } from "../erpnext-client";

interface Customer {
  name: string;
  customer_name: string;
  customer_details?: string;
  customer_group?: string;
}

/** A site whose Customers are named by a naming series, not after customer_name. */
function seriesNamedSite(initial: Customer[] = []) {
  const customers = new Map(initial.map((c) => [c.name, { ...c }]));
  const calls: string[] = [];
  let sequence = 0;
  const filterOf = (path: string) =>
    JSON.parse(new URL(`http://x${path}`).searchParams.get("filters") ?? "[]") as [
      string,
      string,
      string,
    ][];
  const client = {
    async get(path: string) {
      calls.push(`GET ${path.split("?")[0]}`);
      if (path.startsWith("/api/resource/Customer%20Group")) return { data: { data: [] } };
      const filters = filterOf(path);
      const rows = [...customers.values()].filter((c) =>
        filters.every(
          ([field, , value]) => (c as unknown as Record<string, unknown>)[field] === value,
        ),
      );
      return { data: { data: rows } };
    },
    async post(path: string, body: Record<string, unknown>) {
      calls.push(`POST ${path}`);
      if (path === "/api/resource/Customer") {
        sequence += 1;
        const doc = { ...(body as unknown as Customer), name: `CUST-2026-0000${sequence}` };
        customers.set(doc.name, doc);
        return { data: { data: doc } };
      }
      if (path === "/api/method/frappe.client.rename_doc") {
        const doc = customers.get(body.old_name as string)!;
        customers.delete(doc.name);
        // ERPNext rewrites the display name on rename under "Customer Name" naming.
        customers.set(body.new_name as string, {
          ...doc,
          name: body.new_name as string,
          customer_name: body.new_name as string,
        });
        return { data: { message: body.new_name } };
      }
      throw new ErpNextError("unexpected", 500, null);
    },
    async put(path: string, body: Record<string, unknown>) {
      calls.push(`PUT ${path}`);
      const name = decodeURIComponent(path.slice("/api/resource/Customer/".length));
      Object.assign(customers.get(name)!, body);
      return { data: { data: customers.get(name) } };
    },
  };
  return { client: client as unknown as ErpNextClient, customers, calls };
}

const student = {
  id: "6f1c1c2e-0000-4000-8000-000000000001",
  admissionNumber: "2026-014",
  name: "Lina Hassan",
};

describe("ensureStudentCustomer", () => {
  test("renames a series-named Customer to the admission number and keeps the student's name", async () => {
    const site = seriesNamedSite();
    expect(await ensureStudentCustomer(site.client, student)).toBe("2026-014");
    expect([...site.customers.keys()]).toEqual(["2026-014"]);
    const customer = site.customers.get("2026-014")!;
    expect(customer.customer_name).toBe("Lina Hassan");
    expect(customer.customer_details).toBe(studentCustomerMarker(student.id));
    expect(customer.customer_group).toBeUndefined();
  });

  test("an existing Customer is reused without writing", async () => {
    const site = seriesNamedSite([{ name: "2026-014", customer_name: "Lina Hassan" }]);
    await ensureStudentCustomer(site.client, student);
    expect(site.calls.filter((call) => !call.startsWith("GET"))).toEqual([]);
  });

  test("a Customer left unrenamed by a failed attempt is finished, not duplicated", async () => {
    const site = seriesNamedSite([
      {
        name: "CUST-2026-00099",
        customer_name: "2026-014",
        customer_details: studentCustomerMarker(student.id),
      },
    ]);
    await ensureStudentCustomer(site.client, student);
    expect([...site.customers.keys()]).toEqual(["2026-014"]);
    expect(site.calls).not.toContain("POST /api/resource/Customer");
    expect(site.customers.get("2026-014")!.customer_name).toBe("Lina Hassan");
  });
});
