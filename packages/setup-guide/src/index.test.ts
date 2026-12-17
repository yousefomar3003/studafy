// eslint-disable-next-line import-x/no-unresolved -- "bun:test" is a virtual Bun built-in with no resolvable file path
import { describe, expect, test } from "bun:test";

import {
  SETUP_ROLES,
  SETUP_STEPS,
  SETUP_STEP_IDS,
  findSetupStep,
  stepsAddedAfter,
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
      "einvoicing",
      "late_fee_rule",
      "financial_hold",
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
    const [admin] = summarize(previouslyDone, ["finance_access"], ["ORG_ADMIN"], {
      notApplicableIds: stepsAddedAfter(new Date("2026-12-01T00:00:00Z")),
    });
    expect(admin!.done).toBe(previouslyDone.length);
    expect(admin!.skipped).toBe(1);
    expect(admin!.nextStep?.id).toBe("attendance_settings");
  });

  test("the principal's order is unchanged", () => {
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
  });

  test("finance: fees first, opening balances before the first invoices, then banking, payroll and budgets", () => {
    expect(stepsForRoles(["FINANCE"]).map((step) => step.id)).toEqual([
      "fee_structure",
      "instalments",
      "discounts",
      "student_ai_billing",
      "opening_balances",
      "first_invoices",
      "bank_accounts",
      "payroll_setup",
      "budgets",
    ]);
    // A brand-new school has nothing to carry over; a school with its own payroll or no budget
    // marks those not needed. Every school has a bank account.
    const skippable = (id: string) => findSetupStep(id)?.skippable;
    expect(skippable("opening_balances")).toBe(true);
    expect(skippable("payroll_setup")).toBe(true);
    expect(skippable("budgets")).toBe(true);
    expect(skippable("bank_accounts")).toBe(false);
  });

  test("the school admin's money rules follow the finance role, and are all optional", () => {
    const ids = stepsForRoles(["ORG_ADMIN"]).map((step) => step.id);
    const finance = ids.indexOf("finance_access");
    expect(ids.slice(finance + 1, finance + 4)).toEqual([
      "einvoicing",
      "late_fee_rule",
      "financial_hold",
    ]);
    for (const id of ["einvoicing", "late_fee_rule", "financial_hold"]) {
      expect(findSetupStep(id)?.skippable).toBe(true);
    }
    // Doing the finance yourself is covered by the finance role step's own text.
    expect(findSetupStep("finance_access")?.why.en).toContain("If you do the finance yourself");
  });

  test("each new step says when it was added; the original steps do not", () => {
    const added = SETUP_STEPS.filter((step) => step.addedOn !== undefined).map((step) => step.id);
    expect(added.sort()).toEqual(
      [
        "bank_accounts",
        "budgets",
        "einvoicing",
        "financial_hold",
        "late_fee_rule",
        "opening_balances",
        "payroll_setup",
      ].sort(),
    );
    for (const step of SETUP_STEPS) {
      if (step.addedOn !== undefined) expect(step.addedOn).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    }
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
      ["opening_balances", "todo"],
      ["first_invoices", "done"],
      ["bank_accounts", "todo"],
      ["payroll_setup", "todo"],
      ["budgets", "todo"],
    ]);
    expect(finance!.done).toBe(2);
    expect(finance!.skipped).toBe(1);
    expect(finance!.total).toBe(9);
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
    expect(finance!.total).toBe(8);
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

describe("stepsAddedAfter", () => {
  test("a school created before the money steps were added: just those steps", () => {
    expect(stepsAddedAfter(new Date("2026-11-30T09:00:00Z")).sort()).toEqual(
      [
        "bank_accounts",
        "budgets",
        "einvoicing",
        "financial_hold",
        "late_fee_rule",
        "opening_balances",
        "payroll_setup",
      ].sort(),
    );
  });

  test("a school created on or after the day they were added: none", () => {
    expect(stepsAddedAfter(new Date("2026-12-16T00:00:00Z"))).toEqual([]);
    expect(stepsAddedAfter(new Date("2027-03-01T00:00:00Z"))).toEqual([]);
  });

  test("a school that finished the checklist it started with stays complete for its emails", () => {
    const ids = (role: "ORG_ADMIN" | "FINANCE") =>
      stepsForRoles([role])
        .filter((step) => step.addedOn === undefined)
        .map((step) => step.id);
    const done = [...ids("ORG_ADMIN"), ...ids("FINANCE")];
    const roles = ["ORG_ADMIN", "FINANCE"];
    // In the app, the new steps are on the list...
    expect(totals(summarize(done, [], roles)).complete).toBe(false);
    // ...but the reminder emails count only the steps the school started with.
    const forEmails = summarize(done, [], roles, {
      notApplicableIds: stepsAddedAfter(new Date("2026-10-01T00:00:00Z")),
    });
    expect(totals(forEmails).complete).toBe(true);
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

describe("prerequisites", () => {
  test("every prerequisite is a real step, earlier on the same list, and none wait in a circle", () => {
    for (const step of SETUP_STEPS) {
      for (const id of step.requires ?? []) {
        const required = findSetupStep(id);
        expect(required, `${step.id} requires unknown ${id}`).toBeDefined();
        expect(id).not.toBe(step.id);
        if (required!.role === step.role) expect(required!.order).toBeLessThan(step.order);
      }
    }
    // Depth-first walk over every role: reaching a step already on the path is a circle.
    const visit = (id: string, path: readonly string[]): void => {
      expect(path, `circle: ${[...path, id].join(" → ")}`).not.toContain(id);
      for (const next of findSetupStep(id)?.requires ?? []) visit(next, [...path, id]);
    };
    for (const step of SETUP_STEPS) visit(step.id, []);
  });

  test("students wait for grades and sections, which wait for the school year", () => {
    const [admin] = summarize(["school_profile"], [], ["ORG_ADMIN"]);
    const byId = new Map(admin!.steps.map((step) => [step.id, step]));
    expect(byId.get("grades_sections")!.waitingOn.map((step) => step.id)).toEqual([
      "academic_year",
    ]);
    expect(byId.get("students_parents")!.waitingOn.map((step) => step.id)).toEqual([
      "grades_sections",
    ]);
    // Done steps and steps with nothing left to wait on wait on nothing.
    expect(byId.get("school_profile")!.waitingOn).toEqual([]);
    expect(byId.get("academic_year")!.waitingOn).toEqual([]);
    expect(admin!.nextStep?.id).toBe("academic_year");
  });

  test("the next step is never one that waits on another step", () => {
    const done = ["school_profile", "academic_year", "attendance_settings", "grades_sections"];
    const [admin] = summarize(
      [...done, "teachers_staff", "records", "students_parents"],
      [],
      ["ORG_ADMIN"],
    );
    // The timetable waits on the principal's teacher assignments, so finance access comes first.
    const timetable = admin!.steps.find((step) => step.id === "timetable")!;
    expect(timetable.waitingOn.map((step) => step.id)).toEqual(["teacher_assignments"]);
    expect(admin!.nextStep?.id).toBe("finance_access");
  });

  test("a prerequisite marked not needed or not applying holds nothing back", () => {
    const fees = ["fee_structure", "instalments", "student_ai_billing", "students_parents"];
    const [finance] = summarize(fees, ["discounts"], ["FINANCE"], {
      notApplicableIds: ["einvoicing"],
    });
    const invoices = finance!.steps.find((step) => step.id === "first_invoices")!;
    expect(invoices.waitingOn).toEqual([]);
  });

  test("a list whose every step left waits on another role is not complete and has no next step", () => {
    const [finance] = summarize([], [], ["FINANCE"]);
    expect(finance!.complete).toBe(false);
    // Fees wait on the school admin's grades; the steps that wait on nothing come first.
    expect(finance!.nextStep?.id).toBe("student_ai_billing");
    const blocked = summarize(
      ["student_ai_billing"],
      ["opening_balances", "payroll_setup", "budgets"],
      ["FINANCE"],
      { notApplicableIds: ["bank_accounts"] },
    )[0]!;
    expect(blocked.complete).toBe(false);
    expect(blocked.nextStep).toBeNull();
    expect(totals([blocked]).complete).toBe(false);
  });
});
