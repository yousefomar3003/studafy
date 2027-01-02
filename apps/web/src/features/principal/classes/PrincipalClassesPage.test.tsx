import { ApiError } from "@studafy/api-client";
import { ToastProvider } from "@studafy/ui";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
// eslint-disable-next-line import-x/no-unresolved -- "bun:test" is a virtual Bun built-in with no resolvable file path
import { afterEach, describe, expect, mock, test } from "bun:test";
import { MemoryRouter } from "react-router-dom";

import { AuthProvider } from "../../../lib/auth";
import { expectNoA11yViolations } from "../../../lib/test/axe";
import { createTestSessionStore } from "../../../lib/test/session";
import { todayIso } from "../school/queries";

import type { ComponentType } from "react";

/**
 * The classes list shows each class's grade section; a `timetable:manage` holder can add a class,
 * edit one (only the changed fields are sent), delete one, and add a subject for a new class —
 * creating its course on the way. A session without the permission sees the list read-only.
 */

const today = todayIso();
const CLASS = {
  id: "class-1",
  course_id: "course-1",
  academic_year_id: "year-1",
  term_id: "term-1",
  lead_teacher_id: "teacher-1",
  room_id: null,
  section_id: null,
  code: "MATH-101",
  capacity: null,
  status: "active",
};
const SECTION = {
  id: "sec-10c",
  academic_year_id: "year-1",
  grade_level_id: "grade-10",
  grade_level_name: "Grade 10",
  name: "C",
  student_count: 0,
};
const SUBJECT = { id: "subject-1", code: "MATH", name: "Mathematics", status: "active" };
const COURSE = {
  id: "course-1",
  subject_id: "subject-1",
  code: "MATH101",
  name: "Algebra I",
  status: "active",
  credit_hours: 1,
};

const TERM_1 = {
  id: "term-1",
  academic_year_id: "year-1",
  name: "Term 1",
  starts_on: today,
  ends_on: today,
};
/** An earlier term of the same year, the default source of "Copy from another term". */
const TERM_0 = {
  id: "term-0",
  academic_year_id: "year-1",
  name: "Term 0",
  starts_on: "2000-01-01",
  ends_on: "2000-06-30",
};
let terms: Record<string, unknown>[] = [TERM_1];

/** A section subject row of the bulk endpoints' lists. */
const SECTION_SUBJECT = {
  section_id: "sec-10c",
  grade_level_id: "grade-10",
  grade_level_name: "Grade 10",
  section_name: "C",
};
let generateResult: Record<string, unknown> = {};
let copyResult: Record<string, unknown> = {};

let classes: Record<string, unknown>[] = [CLASS];
let subjects: Record<string, unknown>[] = [SUBJECT];
let courses: Record<string, unknown>[] = [COURSE];
let aiEnabled = true;

const TEACHERS = [
  {
    profile: { id: "teacher-1", user_id: "user-1", employee_number: "T-001" },
    user: { id: "user-1", display_name: "Ada Lovelace" },
  },
];
let teachers = TEACHERS;

const getMock = mock((path: string, init?: { params?: { path?: { subjectId?: string } } }) => {
  switch (path) {
    case "/api/academics/years":
      return Promise.resolve<unknown>({
        data: {
          academic_years: [
            { id: "year-1", name: "Year", status: "active", starts_on: today, ends_on: today },
          ],
          total: 1,
        },
      });
    case "/api/academics/years/{yearId}/terms":
      return Promise.resolve<unknown>({ data: { terms, total: terms.length } });
    case "/api/academics/classes":
      return Promise.resolve<unknown>({ data: { classes, total: classes.length } });
    case "/api/academics/sections":
      return Promise.resolve<unknown>({ data: { sections: [SECTION], total: 1 } });
    case "/api/academics/subjects":
      return Promise.resolve<unknown>({ data: { subjects, total: subjects.length } });
    case "/api/academics/subjects/{subjectId}/courses": {
      const own = courses.filter((course) => course.subject_id === init?.params?.path?.subjectId);
      return Promise.resolve<unknown>({ data: { courses: own, total: own.length } });
    }
    case "/api/teachers":
      return Promise.resolve<unknown>({
        data: { teachers: teachers.map((teacher) => teacher.profile), next_cursor: null },
      });
    case "/api/users":
      return Promise.resolve<unknown>({
        data: { users: teachers.map((teacher) => teacher.user), next_cursor: null },
      });
    case "/api/academics/classes/{classId}/enrollments":
      return Promise.resolve<unknown>({ data: { enrollments: [], total: 0 } });
    case "/api/academics/classes/{classId}/ai-materials":
      return Promise.resolve<unknown>({ data: { class_id: "class-1", enabled: aiEnabled } });
    default:
      return Promise.resolve<unknown>({ data: undefined });
  }
});
const postMock = mock((path: string, init: { body: Record<string, unknown> }): Promise<unknown> => {
  if (path === "/api/academics/classes/generate") {
    return Promise.resolve({ data: { ...generateResult, dry_run: init.body.dry_run } });
  }
  if (path === "/api/academics/classes/copy-from-term") {
    return Promise.resolve({ data: { ...copyResult, dry_run: init.body.dry_run } });
  }
  if (path === "/api/academics/subjects") {
    const subject = { id: "subject-2", ...init.body };
    subjects = [...subjects, subject];
    return Promise.resolve({ data: subject });
  }
  if (path === "/api/academics/subjects/{subjectId}/courses") {
    const course = { id: "course-2", ...init.body };
    courses = [...courses, course];
    return Promise.resolve({ data: course });
  }
  if (path === "/api/teachers") {
    const profile = {
      id: "teacher-2",
      user_id: "user-2",
      employee_number: String(init.body.employee_number),
    };
    teachers = [
      ...teachers,
      { profile, user: { id: "user-2", display_name: String(init.body.display_name) } },
    ];
    return Promise.resolve({ data: profile });
  }
  const created = { id: "class-2", room_id: null, ...init.body };
  classes = [...classes, created];
  return Promise.resolve({ data: created });
});
const patchMock = mock((_path: string, init: { body: Record<string, unknown> }) => {
  classes = [{ ...CLASS, ...init.body }];
  return Promise.resolve<unknown>({ data: classes[0] });
});
const putMock = mock((_path: string, init: { body: { enabled: boolean } }) => {
  aiEnabled = init.body.enabled;
  return Promise.resolve<unknown>({ data: { class_id: "class-1", enabled: aiEnabled } });
});
const deleteMock = mock((_path: string, _init?: unknown) => {
  classes = [];
  return Promise.resolve<unknown>({ data: undefined });
});
mock.module("../../../lib/api", () => ({
  api: { GET: getMock, POST: postMock, PATCH: patchMock, PUT: putMock, DELETE: deleteMock },
}));

async function renderAs(role: string, entry = "/portal/principal/classes") {
  const Page: ComponentType = (await import("./PrincipalClassesPage")).default;
  const store = await createTestSessionStore([role]);
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <AuthProvider store={store}>
      <QueryClientProvider client={queryClient}>
        <ToastProvider>
          <MemoryRouter initialEntries={[entry]}>
            <main>
              <Page />
            </main>
          </MemoryRouter>
        </ToastProvider>
      </QueryClientProvider>
    </AuthProvider>,
  );
}

/** Opens the `Select` labelled `label` inside `scope` and picks the option named `option`. */
async function choose(scope: HTMLElement, label: RegExp, option: string) {
  const combobox = within(scope).getByRole("combobox", { name: label }) as HTMLButtonElement;
  await waitFor(() => expect(combobox.disabled).toBe(false));
  fireEvent.click(combobox);
  fireEvent.click(await within(scope).findByRole("option", { name: option }));
}

function generated(overrides: Record<string, unknown> = {}) {
  return {
    academic_year_id: "year-1",
    term_id: "term-1",
    counts: { to_create: 1, already_exist: 1, no_teacher: 1, new_courses: 1, enrollments: 25 },
    to_create: [
      {
        ...SECTION_SUBJECT,
        subject_id: "subject-2",
        subject_name: "Arabic",
        code: "Grade 10 C — Arabic (T1)",
        course_id: null,
        course_code: "ARB",
        new_course: true,
        lead_teacher_id: "teacher-1",
        class_id: null,
      },
    ],
    already_exist: [
      {
        ...SECTION_SUBJECT,
        subject_id: "subject-1",
        subject_name: "Mathematics",
        class_id: "class-1",
        code: "MATH-101",
      },
    ],
    no_teacher: [{ ...SECTION_SUBJECT, subject_id: "subject-3", subject_name: "Art" }],
    new_courses: [
      {
        subject_id: "subject-2",
        subject_name: "Arabic",
        code: "ARB",
        name: "Arabic",
        course_id: null,
      },
    ],
    ...overrides,
  };
}

afterEach(() => {
  cleanup();
  terms = [TERM_1];
  generateResult = {};
  copyResult = {};
  classes = [CLASS];
  subjects = [SUBJECT];
  courses = [COURSE];
  aiEnabled = true;
  teachers = TEACHERS;
  getMock.mockClear();
  putMock.mockClear();
  postMock.mockClear();
  patchMock.mockClear();
  deleteMock.mockClear();
});

describe("PrincipalClassesPage", () => {
  test("adds a class in the selected year and term", async () => {
    await renderAs("PRINCIPAL");

    fireEvent.click(await screen.findByRole("button", { name: "Add class" }));
    const dialog = await screen.findByRole("dialog", { name: "Add a class" });
    await choose(dialog, /^Course/, "MATH101 – Algebra I");
    await choose(dialog, /^Lead teacher/, "Ada Lovelace");
    await choose(dialog, /^Grade section/, "Grade 10 – C");
    fireEvent.change(within(dialog).getByRole("textbox", { name: /^Class code/ }), {
      target: { value: " MATH-102 " },
    });
    fireEvent.change(within(dialog).getByRole("spinbutton", { name: /^Capacity/ }), {
      target: { value: "25" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Add class" }));

    await waitFor(() =>
      expect(postMock).toHaveBeenCalledWith("/api/academics/classes", {
        body: {
          course_id: "course-1",
          academic_year_id: "year-1",
          term_id: "term-1",
          lead_teacher_id: "teacher-1",
          code: "MATH-102",
          capacity: 25,
          status: "planned",
          section_id: "sec-10c",
        },
      }),
    );
    await screen.findByText("Class added");
    expect(await screen.findByRole("cell", { name: "MATH-102" })).toBeTruthy();
  });

  test("explains a duplicate class code", async () => {
    postMock.mockImplementationOnce(() =>
      Promise.reject(
        new ApiError({
          status: 409,
          title: "Conflict",
          code: "CONFLICT_DUPLICATE_ENTRY",
          detail: "duplicate key",
          instance: null,
          type: null,
          request_id: null,
          problem: null,
        }),
      ),
    );
    await renderAs("PRINCIPAL");

    fireEvent.click(await screen.findByRole("button", { name: "Add class" }));
    const dialog = await screen.findByRole("dialog", { name: "Add a class" });
    await choose(dialog, /^Course/, "MATH101 – Algebra I");
    await choose(dialog, /^Lead teacher/, "Ada Lovelace");
    fireEvent.change(within(dialog).getByRole("textbox", { name: /^Class code/ }), {
      target: { value: "MATH-101" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Add class" }));

    expect(
      await screen.findByText(
        'A class with the code "MATH-101" already exists. Choose another code.',
      ),
    ).toBeTruthy();
    // The form stays open so the code can be fixed.
    expect(screen.getByRole("dialog", { name: "Add a class" })).toBeTruthy();
  });

  test("edits a class, sending only the changed fields, and lists its new section", async () => {
    await renderAs("PRINCIPAL");

    fireEvent.click(await screen.findByRole("button", { name: "Edit MATH-101" }));
    const dialog = await screen.findByRole("dialog", { name: "Edit MATH-101" });
    // Prefilled from the class.
    expect(
      (within(dialog).getByRole("textbox", { name: /^Class code/ }) as HTMLInputElement).value,
    ).toBe("MATH-101");
    // A class's course can't change once it exists.
    expect(
      (within(dialog).getByRole("combobox", { name: /^Course/ }) as HTMLButtonElement).disabled,
    ).toBe(true);
    expect(within(dialog).queryByRole("button", { name: "Add new course" })).toBeNull();
    const save = within(dialog).getByRole("button", { name: "Save changes" });
    expect((save as HTMLButtonElement).disabled).toBe(true);

    await choose(dialog, /^Grade section/, "Grade 10 – C");
    fireEvent.change(within(dialog).getByRole("spinbutton", { name: /^Capacity/ }), {
      target: { value: "30" },
    });
    fireEvent.click(save);

    await waitFor(() =>
      expect(patchMock).toHaveBeenCalledWith("/api/academics/classes/{classId}", {
        params: { path: { classId: "class-1" } },
        body: { capacity: 30, section_id: "sec-10c" },
      }),
    );
    expect(await screen.findByRole("cell", { name: "Grade 10 – C" })).toBeTruthy();
  });

  test("turns off using the class's materials with the AI study assistant", async () => {
    await renderAs("PRINCIPAL");

    fireEvent.click(await screen.findByRole("button", { name: "Edit MATH-101" }));
    const dialog = await screen.findByRole("dialog", { name: "Edit MATH-101" });
    const checkbox = within(dialog).getByRole("checkbox", {
      name: "Use this class's materials with the AI study assistant",
    }) as HTMLInputElement;
    await waitFor(() => expect(checkbox.checked).toBe(true));
    const save = within(dialog).getByRole("button", { name: "Save changes" }) as HTMLButtonElement;
    expect(save.disabled).toBe(true);

    fireEvent.click(checkbox);
    expect(within(dialog).getByText(/not sent to our AI provider/)).toBeTruthy();
    fireEvent.click(save);

    await waitFor(() =>
      expect(putMock).toHaveBeenCalledWith("/api/academics/classes/{classId}/ai-materials", {
        params: { path: { classId: "class-1" } },
        body: { enabled: false },
      }),
    );
    // Only the AI setting changed, so the class itself is not patched.
    expect(patchMock).not.toHaveBeenCalled();
    await screen.findByText("Class saved");
  });

  test("deletes a class after confirming", async () => {
    await renderAs("ORG_ADMIN");

    fireEvent.click(await screen.findByRole("button", { name: "Delete MATH-101" }));
    const confirm = await screen.findByRole("dialog", { name: "Delete MATH-101?" });
    expect(within(confirm).getByText(/cancelled instead of deleted/)).toBeTruthy();
    fireEvent.click(within(confirm).getByRole("button", { name: "Delete" }));

    await waitFor(() =>
      expect(deleteMock).toHaveBeenCalledWith("/api/academics/classes/{classId}", {
        params: { path: { classId: "class-1" } },
      }),
    );
    await screen.findByText("Class removed");
  });

  test("shows the list read-only to a session without timetable:manage", async () => {
    classes = [{ ...CLASS, section_id: "sec-10c" }];
    await renderAs("INSTRUCTOR");

    expect(await screen.findByRole("cell", { name: "Grade 10 – C" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Add class" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Edit MATH-101" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Delete MATH-101" })).toBeNull();
    expect(screen.queryByRole("button", { name: /Import/ })).toBeNull();
    expect(screen.queryByRole("button", { name: "Create from teacher assignments" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Copy from another term" })).toBeNull();
    expect(screen.queryByRole("link", { name: "Grades & sections" })).toBeNull();
    // Classes are scheduled by grade section; rooms aren't part of the list.
    expect(screen.queryByRole("columnheader", { name: "Room" })).toBeNull();
  });

  test("offers the import and the sections link to a principal, and passes an accessibility check", async () => {
    const { container } = await renderAs("PRINCIPAL");

    expect(await screen.findByRole("button", { name: /Import/ })).toBeTruthy();
    expect(screen.getByRole("link", { name: "Grades & sections" }).getAttribute("href")).toBe(
      "/portal/principal/sections",
    );
    await screen.findByRole("button", { name: "Edit MATH-101" });
    await expectNoA11yViolations(container);

    fireEvent.click(screen.getByRole("button", { name: "Add class" }));
    await screen.findByRole("dialog", { name: "Add a class" });
    await expectNoA11yViolations(container);
  });
});

describe("AddSubjectModal", () => {
  /** Opens "Add a subject" from the class form. */
  async function openAddSubject() {
    fireEvent.click(await screen.findByRole("button", { name: "Add class" }));
    const form = await screen.findByRole("dialog", { name: "Add a class" });
    fireEvent.click(within(form).getByRole("button", { name: "Add new subject" }));
    return screen.findByRole("dialog", { name: "Add a subject" });
  }

  const type = (dialog: HTMLElement, name: RegExp, value: string) =>
    fireEvent.change(within(dialog).getByRole("textbox", { name }), { target: { value } });

  /** The subject and course lists must be known before a name can be checked against them. */
  async function submit(dialog: HTMLElement) {
    const button = within(dialog).getByRole("button", { name: "Add subject" }) as HTMLButtonElement;
    await waitFor(() => expect(button.disabled).toBe(false));
    fireEvent.click(button);
  }

  test("one typed name creates the subject and its course, then selects the course", async () => {
    await renderAs("PRINCIPAL");

    const dialog = await openAddSubject();
    expect(within(dialog).queryByRole("combobox")).toBeNull();
    type(dialog, /^Subject name/, " Physics ");
    type(dialog, /^Arabic name/, " الفيزياء ");
    await submit(dialog);

    await waitFor(() =>
      expect(postMock).toHaveBeenCalledWith("/api/academics/subjects/{subjectId}/courses", {
        params: { path: { subjectId: "subject-2" } },
        body: {
          subject_id: "subject-2",
          code: "PHYS",
          name: "Physics",
          name_ar: "الفيزياء",
          status: "active",
          credit_hours: 1,
        },
      }),
    );
    expect(postMock).toHaveBeenCalledWith("/api/academics/subjects", {
      body: { code: "PHYS", name: "Physics", name_ar: "الفيزياء", status: "active" },
    });

    // Back on the class form, with the new course chosen.
    const back = await screen.findByRole("dialog", { name: "Add a class" });
    await waitFor(() =>
      expect(within(back).getByRole("combobox", { name: /^Course/ }).textContent).toContain(
        "PHYS – Physics",
      ),
    );
  });

  test("a code already in use gets a number", async () => {
    await renderAs("PRINCIPAL");

    const dialog = await openAddSubject();
    type(dialog, /^Subject name/, "Math");
    await submit(dialog);

    await waitFor(() =>
      expect(postMock).toHaveBeenCalledWith("/api/academics/subjects", {
        body: { code: "MATH-2", name: "Math", status: "active" },
      }),
    );
  });

  test("a subject already in the list is not added twice", async () => {
    await renderAs("PRINCIPAL");

    const dialog = await openAddSubject();
    type(dialog, /^Subject name/, "mathematics");

    expect(await within(dialog).findByText("This subject is already in the list.")).toBeTruthy();
    expect(
      (within(dialog).getByRole("button", { name: "Add subject" }) as HTMLButtonElement).disabled,
    ).toBe(true);
  });

  test("a listed subject with no course only gets its course", async () => {
    courses = [];
    await renderAs("PRINCIPAL");

    const dialog = await openAddSubject();
    type(dialog, /^Subject name/, "Mathematics");
    await submit(dialog);

    await waitFor(() =>
      expect(postMock).toHaveBeenCalledWith("/api/academics/subjects/{subjectId}/courses", {
        params: { path: { subjectId: "subject-1" } },
        body: {
          subject_id: "subject-1",
          code: "MATH",
          name: "Mathematics",
          status: "active",
          credit_hours: 1,
        },
      }),
    );
    expect(postMock).not.toHaveBeenCalledWith("/api/academics/subjects", expect.anything());
  });

  test("a removed subject comes back instead of being added again", async () => {
    subjects = [{ ...SUBJECT, status: "archived" }];
    await renderAs("PRINCIPAL");

    const dialog = await openAddSubject();
    type(dialog, /^Subject name/, "Mathematics");
    await submit(dialog);

    await waitFor(() =>
      expect(patchMock).toHaveBeenCalledWith("/api/academics/subjects/{subjectId}", {
        params: { path: { subjectId: "subject-1" } },
        body: { status: "active" },
      }),
    );
    expect(postMock).not.toHaveBeenCalled();
  });

  test("a school admin adds a teacher from the class form, and the class gets them", async () => {
    await renderAs("ORG_ADMIN");

    fireEvent.click(await screen.findByRole("button", { name: "Add class" }));
    const dialog = await screen.findByRole("dialog", { name: "Add a class" });
    await choose(dialog, /^Course/, "MATH101 – Algebra I");
    fireEvent.click(within(dialog).getByRole("button", { name: "Add new teacher" }));

    const teacherDialog = await screen.findByRole("dialog", { name: "Add a teacher" });
    fireEvent.change(within(teacherDialog).getByRole("textbox", { name: /^Full name/ }), {
      target: { value: " Grace Hopper " },
    });
    fireEvent.change(within(teacherDialog).getByRole("textbox", { name: /^Employee number/ }), {
      target: { value: "T-002" },
    });
    fireEvent.click(within(teacherDialog).getByRole("button", { name: "Add teacher" }));

    await waitFor(() =>
      expect(postMock).toHaveBeenCalledWith("/api/teachers", {
        body: {
          display_name: "Grace Hopper",
          employee_number: "T-002",
          employment_status: "active",
        },
      }),
    );
    await screen.findByText("Teacher added");
    const teacher = within(dialog).getByRole("combobox", { name: /^Lead teacher/ });
    await waitFor(() => expect(teacher.textContent).toContain("Grace Hopper"));

    fireEvent.change(within(dialog).getByRole("textbox", { name: /^Class code/ }), {
      target: { value: "MATH-103" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Add class" }));
    await waitFor(() =>
      expect(postMock).toHaveBeenCalledWith(
        "/api/academics/classes",
        expect.objectContaining({
          body: expect.objectContaining({ lead_teacher_id: "teacher-2" }),
        }),
      ),
    );
  });

  test("a principal, who cannot create teachers, is not offered to add one", async () => {
    await renderAs("PRINCIPAL");

    fireEvent.click(await screen.findByRole("button", { name: "Add class" }));
    const dialog = await screen.findByRole("dialog", { name: "Add a class" });
    expect(within(dialog).getByRole("button", { name: "Add new subject" })).toBeTruthy();
    expect(within(dialog).queryByRole("button", { name: "Add new teacher" })).toBeNull();
  });
});

describe("PrincipalClassesPage bulk set-up", () => {
  /** Clicks a bulk action once the selected term has loaded (the actions wait for it). */
  async function openBulk(name: string) {
    const button = (await screen.findByRole("button", { name })) as HTMLButtonElement;
    await waitFor(() => expect(button.disabled).toBe(false));
    fireEvent.click(button);
  }

  test("previews classes from teacher assignments, warns about subjects with no teacher, then creates them", async () => {
    generateResult = generated();
    const { container } = await renderAs("PRINCIPAL");

    await openBulk("Create from teacher assignments");
    const dialog = await screen.findByRole("dialog", {
      name: "Create classes from teacher assignments",
    });
    await within(dialog).findByText("Grade 10 C — Arabic (T1) · Ada Lovelace");
    expect(postMock).toHaveBeenCalledWith("/api/academics/classes/generate", {
      body: { term_id: "term-1", locale: "en", dry_run: true },
    });
    expect(within(dialog).getByText("1 subject has no teacher")).toBeTruthy();
    expect(within(dialog).getByText("Grade 10 – C: Art")).toBeTruthy();
    expect(within(dialog).getByRole("link", { name: "Assign teachers" }).getAttribute("href")).toBe(
      "/portal/principal/academic-setup/sections",
    );
    expect(
      within(dialog).getByText("A course will be added for subjects that have none: Arabic."),
    ).toBeTruthy();
    await expectNoA11yViolations(container);

    fireEvent.click(within(dialog).getByRole("button", { name: "Create 1 class" }));
    await waitFor(() =>
      expect(postMock).toHaveBeenCalledWith("/api/academics/classes/generate", {
        body: { term_id: "term-1", locale: "en", dry_run: false },
      }),
    );
    await screen.findByText("1 class created");
    await waitFor(() =>
      expect(
        screen.queryByRole("dialog", { name: "Create classes from teacher assignments" }),
      ).toBeNull(),
    );
  });

  test("the setup guide's link opens Create from teacher assignments, once", async () => {
    generateResult = generated();
    await renderAs("PRINCIPAL", "/portal/principal/classes?create=assignments");

    const dialog = await screen.findByRole("dialog", {
      name: "Create classes from teacher assignments",
    });
    await within(dialog).findByText("Grade 10 C — Arabic (T1) · Ada Lovelace");
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    await waitFor(() =>
      expect(
        screen.queryByRole("dialog", { name: "Create classes from teacher assignments" }),
      ).toBeNull(),
    );
  });

  test("the setup guide's link opens nothing for a session that cannot manage classes", async () => {
    classes = [{ ...CLASS, section_id: "sec-10c" }];
    await renderAs("INSTRUCTOR", "/portal/principal/classes?create=assignments");
    expect(await screen.findByRole("cell", { name: "Grade 10 – C" })).toBeTruthy();
    expect(
      screen.queryByRole("dialog", { name: "Create classes from teacher assignments" }),
    ).toBeNull();
  });

  test("offers nothing to create when every subject already has a class", async () => {
    generateResult = generated({
      counts: { to_create: 0, already_exist: 1, no_teacher: 0, new_courses: 0, enrollments: 0 },
      to_create: [],
      no_teacher: [],
      new_courses: [],
    });
    await renderAs("PRINCIPAL");

    await openBulk("Create from teacher assignments");
    const dialog = await screen.findByRole("dialog", {
      name: "Create classes from teacher assignments",
    });
    await within(dialog).findByText(
      "Nothing to create: every subject with a teacher already has a class this term.",
    );
    expect(within(dialog).queryByText(/has no teacher/)).toBeNull();
    const confirm = within(dialog).getByRole("button", { name: "Create 0 classes" });
    expect((confirm as HTMLButtonElement).disabled).toBe(true);
  });

  test("copies the previous term's classes into the selected term", async () => {
    terms = [TERM_0, TERM_1];
    copyResult = {
      source_term_id: "term-0",
      target_term_id: "term-1",
      counts: { to_create: 1, already_exist: 0, skipped: 1, enrollments: 25 },
      to_create: [
        {
          source_class_id: "old-1",
          source_code: "Grade 10 C — Arabic (T0)",
          course_id: "course-2",
          course_name: "Arabic",
          subject_id: "subject-2",
          subject_name: "Arabic",
          section_id: "sec-10c",
          grade_level_name: "Grade 10",
          section_name: "C",
          code: "Grade 10 C — Arabic (T1)",
          lead_teacher_id: "teacher-1",
          class_id: null,
        },
      ],
      already_exist: [],
      skipped: [
        {
          source_class_id: "old-2",
          source_code: "SCI-9",
          course_id: "course-3",
          course_name: "Science",
          subject_id: "subject-4",
          subject_name: "Science",
          section_id: null,
          grade_level_name: "Grade 9",
          section_name: "A",
          reason: "teacher_left",
        },
      ],
    };
    await renderAs("PRINCIPAL");

    await openBulk("Copy from another term");
    const dialog = await screen.findByRole("dialog", { name: "Copy classes into Term 1" });
    await within(dialog).findByText("Grade 10 C — Arabic (T1) · Ada Lovelace");
    expect(postMock).toHaveBeenCalledWith("/api/academics/classes/copy-from-term", {
      body: { source_term_id: "term-0", target_term_id: "term-1", locale: "en", dry_run: true },
    });
    expect(within(dialog).getByText("SCI-9: its teacher has left the school")).toBeTruthy();

    fireEvent.click(within(dialog).getByRole("button", { name: "Copy 1 class" }));
    await waitFor(() =>
      expect(postMock).toHaveBeenCalledWith("/api/academics/classes/copy-from-term", {
        body: { source_term_id: "term-0", target_term_id: "term-1", locale: "en", dry_run: false },
      }),
    );
    await screen.findByText("1 class created");
  });
});
