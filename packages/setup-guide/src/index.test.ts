// eslint-disable-next-line import-x/no-unresolved -- "bun:test" is a virtual Bun built-in with no resolvable file path
import { describe, expect, test } from "bun:test";

import {
  SETUP_ROLES,
  SETUP_STEPS,
  SETUP_STEP_IDS,
  findSetupStep,
  stepsForRoles,
  summarize,
  totals,
} from "./index";

describe("SETUP_STEPS", () => {
  test("ids are unique, snake_case and fit app.school_setup_skips.step_id", () => {
    expect(new Set(SETUP_STEP_IDS).size).toBe(SETUP_STEP_IDS.length);
    for (const id of SETUP_STEP_IDS) expect(id).toMatch(/^[a-z][a-z0-9_]{0,63}$/);
  });

  test("each role's steps are numbered 1..n without gaps", () => {
    for (const role of SETUP_ROLES) {
      const orders = SETUP_STEPS.filter((step) => step.role === role)
        .map((step) => step.order)
        .sort((a, b) => a - b);
      expect(orders.length).toBeGreaterThan(0);
      expect(orders).toEqual(orders.map((_, index) => index + 1));
    }
  });

  test("every step has a portal path and both languages", () => {
    for (const step of SETUP_STEPS) {
      expect(step.path).toMatch(/^\/portal\//);
      for (const text of [step.title, step.why]) {
        expect(text.en.trim()).not.toBe("");
        // Arabic text, not a copy of the English.
        expect(text.ar).toMatch(/[؀-ۿ]/);
      }
    }
  });

  test("the school admin's steps come in the approved order", () => {
    expect(stepsForRoles(["ORG_ADMIN"]).map((step) => step.id)).toEqual([
      "school_profile",
      "academic_year",
      "attendance_settings",
      "grades_sections",
      "teachers_staff",
      "records",
      "students_parents",
      "timetable",
      "finance_access",
      "login_slips",
      "first_announcement",
    ]);
    // The year step says the year has to be started, not only created.
    expect(findSetupStep("academic_year")?.title.en).toBe("Create and start the school year");
  });

  test("choosing school days and the attendance mode comes right after starting the year", () => {
    const steps = stepsForRoles(["ORG_ADMIN"]);
    const year = steps.findIndex((step) => step.id === "academic_year");
    const attendance = steps[year + 1];
    expect(attendance?.id).toBe("attendance_settings");
    expect(attendance?.order).toBe(steps[year]!.order + 1);
    expect(attendance?.title.en).toBe("Choose school days and how attendance is taken");
    expect(attendance?.path).toBe("/portal/admin/settings");
    expect(attendance?.skippable).toBe(false);
  });

  test("a school that had finished the old checklist keeps every tick and has one new step", () => {
    const previouslyDone = [
      "school_profile",
      "academic_year",
      "grades_sections",
      "teachers_staff",
      "records",
      "students_parents",
      "timetable",
      "login_slips",
      "first_announcement",
    ];
    const [admin] = summarize(previouslyDone, ["finance_access"], ["ORG_ADMIN"]);
    expect(admin!.done).toBe(previouslyDone.length);
    expect(admin!.skipped).toBe(1);
    expect(admin!.nextStep?.id).toBe("attendance_settings");
  });

  test("the principal's and finance's orders are unchanged", () => {
    expect(stepsForRoles(["PRINCIPAL"]).map((step) => step.id)).toEqual([
      "grading_system",
      "subjects",
      "weights",
      "teacher_assignments",
      "coordinators",
      "report_card",
      "exam_weeks",
      "lesson_plan_approvals",
      "graduation_requirements",
    ]);
    expect(stepsForRoles(["FINANCE"]).map((step) => step.id)).toEqual([
      "fee_structure",
      "instalments",
      "discounts",
      "student_ai_billing",
      "first_invoices",
    ]);
  });

  test("findSetupStep finds by id", () => {
    expect(findSetupStep("weights")?.role).toBe("PRINCIPAL");
    expect(findSetupStep("nope")).toBeUndefined();
  });
});

describe("stepsForRoles", () => {
  test("returns the held roles' steps in role then step order", () => {
    const steps = stepsForRoles(["FINANCE", "ORG_ADMIN", "INSTRUCTOR"]);
    expect(steps[0]!.id).toBe("school_profile");
    expect(steps.every((step) => step.role !== "PRINCIPAL")).toBe(true);
    const roles = steps.map((step) => step.role);
    expect(roles.indexOf("FINANCE")).toBeGreaterThan(roles.lastIndexOf("ORG_ADMIN"));
  });

  test("a role without a checklist gets nothing", () => {
    expect(stepsForRoles(["PARENT", "INSTRUCTOR"])).toEqual([]);
  });
});

describe("summarize", () => {
  test("statuses, counts and the next step", () => {
    const [finance] = summarize(["fee_structure", "first_invoices"], ["discounts"], ["FINANCE"]);
    expect(finance!.role).toBe("FINANCE");
    expect(finance!.steps.map((step) => [step.id, step.status])).toEqual([
      ["fee_structure", "done"],
      ["instalments", "todo"],
      ["discounts", "skipped"],
      ["student_ai_billing", "todo"],
      ["first_invoices", "done"],
    ]);
    expect(finance!.done).toBe(2);
    expect(finance!.skipped).toBe(1);
    expect(finance!.total).toBe(5);
    expect(finance!.complete).toBe(false);
    expect(finance!.nextStep?.id).toBe("instalments");
  });

  test("done wins over a skip, and a skip of a required step is ignored", () => {
    const [principal] = summarize(["coordinators"], ["coordinators", "weights"], ["PRINCIPAL"]);
    const status = new Map(principal!.steps.map((step) => [step.id, step.status]));
    expect(status.get("coordinators")).toBe("done");
    expect(status.get("weights")).toBe("todo");
    expect(principal!.skipped).toBe(0);
  });

  test("not-applicable steps leave the list and the total", () => {
    const [finance] = summarize([], [], ["FINANCE"], { notApplicableIds: ["student_ai_billing"] });
    expect(finance!.steps.map((step) => step.id)).not.toContain("student_ai_billing");
    expect(finance!.total).toBe(4);
  });

  test("a list of only done and skipped steps is complete", () => {
    const ids = stepsForRoles(["PRINCIPAL"]).map((step) => step.id);
    const required = ids.filter((id) => !findSetupStep(id)!.skippable);
    const [principal] = summarize(
      required,
      ["coordinators", "graduation_requirements"],
      ["PRINCIPAL"],
    );
    expect(principal!.complete).toBe(true);
    expect(principal!.nextStep).toBeNull();
    expect(principal!.done + principal!.skipped).toBe(principal!.total);
  });

  test("sections follow SETUP_ROLES order; unknown ids and roles are ignored", () => {
    const sections = summarize(["not_a_step"], ["also_not"], ["FINANCE", "PARENT", "ORG_ADMIN"]);
    expect(sections.map((section) => section.role)).toEqual(["ORG_ADMIN", "FINANCE"]);
    expect(sections.every((section) => section.done === 0 && section.skipped === 0)).toBe(true);
  });
});

describe("totals", () => {
  test("adds the sections up and takes the first section's next step", () => {
    const sections = summarize(["school_profile"], ["discounts"], ["ORG_ADMIN", "FINANCE"]);
    const all = totals(sections);
    expect(all.done).toBe(1);
    expect(all.skipped).toBe(1);
    expect(all.total).toBe(sections[0]!.total + sections[1]!.total);
    expect(all.nextStep?.id).toBe("academic_year");
    expect(totals([]).complete).toBe(true);
  });
});
