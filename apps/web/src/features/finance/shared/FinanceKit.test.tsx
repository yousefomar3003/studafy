import { act, cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
// eslint-disable-next-line import-x/no-unresolved -- "bun:test" is a virtual Bun built-in with no resolvable file path
import { afterEach, describe, expect, mock, spyOn, test } from "bun:test";

import { i18next } from "../../../lib/i18n/i18next";
import { localeStore } from "../../../lib/i18n/store";
import { expectNoA11yViolations } from "../../../lib/test/axe";
import { renderFinance } from "../test-utils";

import { ExportExcelButton, PrintButton } from "./ExportExcelButton";
import { FinanceDataGrid } from "./FinanceDataGrid";
import { FinancePageHeader } from "./FinancePageHeader";
import { FinancePager, FinanceToolbar } from "./FinanceToolbar";

afterEach(async () => {
  cleanup();
  localeStore.setLocale("en");
  await act(() => i18next.changeLanguage("en"));
});

/** The kit's buttons and links in DOM (= visual, start to end) order. */
function actionNames(group: HTMLElement): string[] {
  return Array.from(group.querySelectorAll<HTMLElement>(".sf-button")).map(
    (element) => element.textContent?.trim() ?? "",
  );
}

describe("FinancePageHeader", () => {
  test("puts the title, description and help link on one side and the actions on the other", async () => {
    const { container } = await renderFinance(
      <FinancePageHeader
        title="Invoices"
        description="Every invoice the school sent."
        helpTo="/help/create-invoice-batch"
        links={[{ label: "Past invoice runs", to: "/portal/finance/invoices/batches" }]}
        secondaryActions={[{ label: "Check", onClick: () => undefined }]}
        actions={<PrintButton />}
        moreActions={[{ label: "Cancel invoice", danger: true, onClick: () => undefined }]}
        primaryAction={{ label: "Generate invoices", to: "/portal/finance/invoices/batches/new" }}
      />,
    );

    expect(screen.getByRole("heading", { level: 1, name: "Invoices" })).toBeTruthy();
    expect(screen.getByText("Every invoice the school sent.")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Guide for this page" }).getAttribute("href")).toBe(
      "/help/create-invoice-batch",
    );

    const actions = screen.getByRole("group", { name: "Page actions" });
    // Links, other actions, More, then the one primary action last: the same order on every page.
    expect(actionNames(actions)).toEqual([
      "Past invoice runs",
      "Check",
      "Print",
      "More",
      "Generate invoices",
    ]);
    expect(actions.querySelectorAll(".sf-button--primary")).toHaveLength(1);
    expect(within(actions).getByRole("link", { name: "Generate invoices" }).className).toContain(
      "sf-button--primary",
    );
    expect(within(actions).getByRole("link", { name: "Past invoice runs" }).className).toContain(
      "sf-button--tertiary",
    );
    await expectNoA11yViolations(container);
  });

  test("draws no action area when the page has no actions", async () => {
    await renderFinance(<FinancePageHeader title="Batch run" />);
    expect(screen.getByRole("heading", { level: 1, name: "Batch run" })).toBeTruthy();
    expect(screen.queryByRole("group", { name: "Page actions" })).toBeNull();
  });

  test("draws a destructive action in the danger style wherever it sits", async () => {
    await renderFinance(
      <FinancePageHeader
        title="Fee structures"
        secondaryActions={[{ label: "Delete", danger: true, onClick: () => undefined }]}
      />,
    );
    expect(screen.getByRole("button", { name: "Delete" }).className).toContain("sf-button--danger");
  });

  test("keeps rare actions behind More: opens on click with focus on the first, closes on Escape", async () => {
    const cancel = mock(() => undefined);
    await renderFinance(
      <FinancePageHeader
        title="Invoice"
        moreActions={[
          { label: "Cancel invoice", danger: true, onClick: cancel },
          { label: "Credit note", to: "/portal/finance/adjustments/refunds/new" },
        ]}
      />,
    );

    expect(screen.queryByRole("button", { name: "Cancel invoice" })).toBeNull();
    const more = screen.getByRole("button", { name: "More" });
    expect(more.getAttribute("aria-expanded")).toBe("false");

    fireEvent.click(more);
    expect(more.getAttribute("aria-expanded")).toBe("true");
    const item = screen.getByRole("button", { name: "Cancel invoice" });
    await waitFor(() => expect(document.activeElement).toBe(item));
    expect(item.getAttribute("data-tone")).toBe("danger");
    expect(screen.getByRole("link", { name: "Credit note" }).getAttribute("href")).toBe(
      "/portal/finance/adjustments/refunds/new",
    );

    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByRole("button", { name: "Cancel invoice" })).toBeNull();
    expect(document.activeElement).toBe(more);

    fireEvent.click(more);
    fireEvent.click(screen.getByRole("button", { name: "Cancel invoice" }));
    expect(cancel).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("button", { name: "Cancel invoice" })).toBeNull();
  });

  test("reads in Arabic with the same structure, mirrored only by the page direction", async () => {
    localeStore.setLocale("ar");
    await act(() => i18next.changeLanguage("ar"));
    await renderFinance(
      <FinancePageHeader
        title="الفواتير"
        helpTo="/help/create-invoice-batch"
        moreActions={[{ label: "إلغاء الفاتورة", onClick: () => undefined }]}
        primaryAction={{ label: "إصدار الفواتير", to: "/portal/finance/invoices/batches/new" }}
      />,
    );
    expect(screen.getByRole("link", { name: "دليل هذه الصفحة" })).toBeTruthy();
    const actions = screen.getByRole("group", { name: "إجراءات الصفحة" });
    expect(actionNames(actions)).toEqual(["المزيد", "إصدار الفواتير"]);
  });

  test("its stylesheet mirrors by itself: logical properties only, no left or right", async () => {
    const css = (await Bun.file(new URL("./finance-kit.css", import.meta.url)).text()).replace(
      /\/\*[\s\S]*?\*\//g,
      "",
    );
    expect(css).not.toMatch(/\b(left|right)\b/);
  });
});

describe("FinanceToolbar and FinancePager", () => {
  test("filters first, list actions after them; Previous and Next with the range", async () => {
    const next = mock(() => undefined);
    await renderFinance(
      <>
        <FinanceToolbar actions={<PrintButton />}>
          <label>
            Status <input />
          </label>
        </FinanceToolbar>
        <FinancePager
          range="1–20 of 64"
          hasPrevious={false}
          hasNext
          onPrevious={next}
          onNext={next}
        />
      </>,
    );

    const listActions = screen.getByRole("group", { name: "List actions" });
    expect(within(listActions).getByRole("button", { name: "Print" })).toBeTruthy();
    const toolbar = listActions.parentElement as HTMLElement;
    expect(toolbar.firstElementChild?.className).toBe("finance-toolbar__filters");

    expect(screen.getByText("1–20 of 64")).toBeTruthy();
    expect(
      (screen.getByRole("button", { name: "Previous" }) as HTMLButtonElement).disabled,
    ).toBeTrue();
    fireEvent.click(screen.getByRole("button", { name: "Next" }));
    expect(next).toHaveBeenCalledTimes(1);
  });
});

describe("FinanceDataGrid", () => {
  test("is the shared DataGrid inside the kit's table wrapper, so a wide list scrolls in its card", async () => {
    const { container } = await renderFinance(
      <FinanceDataGrid
        caption="Invoices"
        columns={[{ id: "number", header: "Number", renderCell: (row: { id: string }) => row.id }]}
        rows={[{ id: "ACC-SINV-1" }]}
        getRowId={(row) => row.id}
      />,
    );

    const wrapper = container.querySelector(".finance-table");
    expect(wrapper).toBeTruthy();
    expect(wrapper?.querySelector(".sf-data-grid__scroll")).toBeTruthy();
    expect(within(wrapper as HTMLElement).getByText("ACC-SINV-1")).toBeTruthy();
  });

  test("its stylesheet tightens table cells and marks the scroll edge only inside the wrapper", async () => {
    const css = await Bun.file(new URL("./finance-kit.css", import.meta.url)).text();
    expect(css).toMatch(/\.finance-table \.sf-table__cell/);
    expect(css).toMatch(/\.finance-table \.sf-data-grid__scroll/);
  });
});

describe("ExportExcelButton", () => {
  test("says Export to Excel, shows a spinner while the file is built, then downloads it", async () => {
    const createUrl = spyOn(URL, "createObjectURL").mockReturnValue("blob:file");
    const revokeUrl = spyOn(URL, "revokeObjectURL").mockReturnValue(undefined);
    const click = spyOn(HTMLAnchorElement.prototype, "click").mockReturnValue(undefined);
    let finish: (value: { rows: string[][]; truncated: boolean }) => void = () => undefined;
    const build = mock(
      () =>
        new Promise<{ rows: string[][]; truncated: boolean }>((resolve) => {
          finish = resolve;
        }),
    );

    await renderFinance(
      <ExportExcelButton filenameBase="invoices" sheetName="Invoices" build={build} />,
    );
    const button = screen.getByRole("button", { name: "Export to Excel" });
    fireEvent.click(button);

    await waitFor(() => expect(button.getAttribute("aria-busy")).toBe("true"));
    expect((button as HTMLButtonElement).disabled).toBeTrue();

    await act(async () => finish({ rows: [["Invoice"], ["ACC-1"]], truncated: true }));
    await waitFor(() => expect(button.getAttribute("aria-busy")).toBeNull());
    expect(build).toHaveBeenCalledTimes(1);
    expect(click).toHaveBeenCalledTimes(1);
    expect(
      await screen.findByText(
        "Only the first 5000 rows were downloaded. Narrow the filters to get the rest.",
        {
          exact: false,
        },
      ),
    ).toBeTruthy();

    createUrl.mockRestore();
    revokeUrl.mockRestore();
    click.mockRestore();
  });

  test("says so when the file could not be built", async () => {
    await renderFinance(
      <ExportExcelButton
        filenameBase="invoices"
        sheetName="Invoices"
        build={() => Promise.reject(new Error("offline"))}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Export to Excel" }));
    expect(
      await screen.findByText("The Excel file could not be prepared. Try again."),
    ).toBeTruthy();
    expect(
      screen.getByRole("button", { name: "Export to Excel" }).getAttribute("aria-busy"),
    ).toBeNull();
  });

  test("is hidden from a role that may not export", async () => {
    await renderFinance(
      <ExportExcelButton
        filenameBase="invoices"
        sheetName="Invoices"
        build={() => ({ rows: [], truncated: false })}
      />,
      { roles: ["PARENT"] },
    );
    expect(screen.queryByRole("button", { name: "Export to Excel" })).toBeNull();
  });
});

describe("PrintButton", () => {
  test("opens the print dialog", async () => {
    const print = spyOn(window, "print").mockReturnValue(undefined);
    await renderFinance(<PrintButton />);
    fireEvent.click(screen.getByRole("button", { name: "Print" }));
    expect(print).toHaveBeenCalledTimes(1);
    print.mockRestore();
  });
});
