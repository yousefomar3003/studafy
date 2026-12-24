import { ApiError } from "@studafy/api-client";
import { ToastProvider } from "@studafy/ui";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
// eslint-disable-next-line import-x/no-unresolved -- "bun:test" is a virtual Bun built-in with no resolvable file path
import { afterEach, describe, expect, mock, test } from "bun:test";

import { i18next } from "../../../lib/i18n/i18next";

import type { AddMemberModalProps } from "./AddMemberModal";
import type { ComponentType } from "react";

/**
 * Adding a member with an email the school already has: the API refuses it with a 409 code, and the
 * modal explains it on the email field with the same messages as the new-user form, instead of the
 * raw API detail.
 */

const getMock = mock((_path: string) => Promise.resolve<unknown>({ data: {} }));
const postMock = mock((_path: string, _init?: unknown) =>
  Promise.resolve<unknown>({ data: { id: "user-1", member_codes: ["PAR-100001"] } }),
);

mock.module("../../../lib/api", () => ({ api: { GET: getMock, POST: postMock } }));

const loadModal = async (): Promise<ComponentType<AddMemberModalProps>> =>
  (await import("./AddMemberModal")).AddMemberModal;

function renderModal(
  Modal: ComponentType<AddMemberModalProps>,
  defaultRole: AddMemberModalProps["defaultRole"] = "PARENT",
) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <ToastProvider>
        <Modal open defaultRole={defaultRole} onClose={() => undefined} />
      </ToastProvider>
    </QueryClientProvider>,
  );
}

function refuseWith(code: string) {
  postMock.mockImplementationOnce(() =>
    Promise.reject(
      new ApiError({
        status: 409,
        title: "Conflict",
        code: code as ApiError["code"],
        detail: "raw api detail",
        instance: null,
        type: null,
        request_id: null,
        problem: null,
      }),
    ),
  );
}

async function submit(labels: { name: RegExp; email: RegExp; submit: string }) {
  fireEvent.change(screen.getByRole("textbox", { name: labels.name }), {
    target: { value: "Rana Haddad" },
  });
  fireEvent.change(screen.getByRole("textbox", { name: labels.email }), {
    target: { value: "rana@example.edu" },
  });
  fireEvent.click(screen.getByRole("button", { name: labels.submit }));
  await waitFor(() => expect(postMock).toHaveBeenCalledTimes(1));
  expect(postMock.mock.calls[0]![0]).toBe("/api/users");
}

const EN = { name: /Full name/, email: /Email \(optional\)/, submit: "Create account" };
const AR = { name: /الاسم الكامل/, email: /البريد الإلكتروني \(اختياري\)/, submit: "إنشاء الحساب" };

afterEach(() => {
  cleanup();
  getMock.mockClear();
  postMock.mockClear();
});

describe("AddMemberModal: an email the school already has", () => {
  test("an existing member is explained on the email field and the form stays open", async () => {
    refuseWith("USER_EMAIL_DUPLICATE");
    renderModal(await loadModal());
    await submit(EN);

    expect(await screen.findByText("Someone in your school already uses this email.")).toBeTruthy();
    expect(screen.getByRole("form", { name: "Add a member" })).toBeTruthy();
    expect(screen.queryByText("raw api detail")).toBeNull();
    expect(screen.queryByText("Couldn't create the account.")).toBeNull();
  });

  test("a pending invitation points to where invitations are listed", async () => {
    refuseWith("INVITATION_ALREADY_PENDING");
    renderModal(await loadModal());
    await submit(EN);

    expect(
      await screen.findByText(
        "This email has already been invited and hasn't accepted yet. Pending invitations are listed under Staff accounts.",
      ),
    ).toBeTruthy();
    expect(screen.queryByText("raw api detail")).toBeNull();
  });

  test("editing the email clears the message", async () => {
    refuseWith("USER_EMAIL_DUPLICATE");
    renderModal(await loadModal());
    await submit(EN);
    await screen.findByText("Someone in your school already uses this email.");

    fireEvent.change(screen.getByRole("textbox", { name: EN.email }), {
      target: { value: "other@example.edu" },
    });
    expect(screen.queryByText("Someone in your school already uses this email.")).toBeNull();
  });

  test("any other error is still a toast with the API's detail", async () => {
    refuseWith("CONFLICT_DUPLICATE_ENTRY");
    renderModal(await loadModal());
    await submit(EN);

    expect(await screen.findByText("Couldn't create the account.")).toBeTruthy();
    expect(screen.getByText("raw api detail")).toBeTruthy();
  });

  test("in Arabic, both messages are translated", async () => {
    await i18next.changeLanguage("ar");
    try {
      refuseWith("USER_EMAIL_DUPLICATE");
      renderModal(await loadModal());
      await submit(AR);
      expect(
        await screen.findByText("يستخدم أحد أعضاء مدرستك هذا البريد الإلكتروني بالفعل."),
      ).toBeTruthy();
      cleanup();
      postMock.mockClear();

      refuseWith("INVITATION_ALREADY_PENDING");
      renderModal(await loadModal());
      await submit(AR);
      expect(
        await screen.findByText(
          "تمت دعوة هذا البريد الإلكتروني بالفعل ولم تُقبل الدعوة بعد. تجد الدعوات المعلّقة في صفحة حسابات الموظفين.",
        ),
      ).toBeTruthy();
      expect(screen.queryByText("raw api detail")).toBeNull();
    } finally {
      await i18next.changeLanguage("en");
    }
  });
});

describe("AddMemberModal: a student's Arabic name", () => {
  test("sends the Arabic name parts the school typed and leaves blank ones out", async () => {
    postMock
      .mockImplementationOnce(() =>
        Promise.resolve<unknown>({ data: { user_id: "user-2", member_codes: ["STU-100001"] } }),
      )
      // No setup code: the account still counts as created (the code is recovered by a reset).
      .mockImplementationOnce(() => Promise.reject(new Error("no code")));
    renderModal(await loadModal(), "STUDENT");
    const fill = (name: RegExp, value: string) =>
      fireEvent.change(screen.getByRole("textbox", { name }), { target: { value } });
    fill(/^First name/, "Rana");
    fill(/^Last name/, "Haddad");
    fill(/^Admission number/, "A-1");
    fill(/^Arabic first name/, " رنا ");
    fill(/^Arabic family name/, "حداد");
    fireEvent.click(screen.getByRole("button", { name: "Create account" }));

    await screen.findByRole("status");
    expect(postMock.mock.calls[0]).toEqual([
      "/api/students",
      {
        body: {
          first_name: "Rana",
          last_name: "Haddad",
          admission_number: "A-1",
          first_name_ar: "رنا",
          last_name_ar: "حداد",
          status: "enrolled",
        },
      },
    ]);
  });
});
