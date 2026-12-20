import { ROLE_PERMISSIONS } from "@studafy/constants";
// eslint-disable-next-line import-x/no-unresolved -- "bun:test" is a virtual Bun built-in with no resolvable file path
import { describe, expect, test } from "bun:test";

import {
  GUIDE_V2_ADDED_ON,
  SETUP_GROUPS,
  SETUP_PHASES,
  SETUP_ROLES,
  SETUP_STEPS,
  SETUP_STEP_IDS,
  effectiveRoles,
  findSetupGroup,
  findSetupStep,
  phaseProgress,
  stepsAddedAfter,
  stepsForRoles,
  stepsOfGroup,
  summarize,
  totals,
} from "./index";

const ids = (steps: readonly { id: string }[]) => steps.map((step) => step.id);

/** The steps a school created before guide v2 had (kept for the email tests). */
const V2_STEPS = [
  "principal_access",
  "attendance_officers",
  "exam_system",
  "subjects",
  "tax_settings",
  "sibling_discount",
  "student_ai_offer",
  "student_ai_optin",
  "alerts_parent_app",
  "extra_admin",
  "custom_lists",
  "calendar_holidays",
  "homeroom_teachers",
  "external_exams",
  "multi_year_results",
  "tawjihi_equivalency",
  "classes",
  "timetable",
  "grading_published",
  "evaluation_templates",
  "electives",
  "learning_outcomes",
  "remedial_sharing",
  "ministry_export",
  "petty_cash",
  "payslip_settings",
];

const MONEY_STEPS = [
  "bank_accounts",
  "budgets",
  "einvoicing",
  "financial_hold",
  "late_fee_rule",
  "opening_balances",
  "payroll_setup",
];

describe("SETUP_STEPS", () => {
  test("ids are unique, snake_case and fit app.school_setup_skips.step_id", () => {
    expect(new Set(SETUP_STEP_IDS).size).toBe(SETUP_STEP_IDS.length);
    for (const id of SETUP_STEP_IDS) expect(id).toMatch(/^[a-z][a-z0-9_]{0,63}$/);
  });

  test("each role's steps are numbered 1..n without gaps, in phase order", () => {
    for (const role of SETUP_ROLES) {
      const steps = stepsForRoles([role]);
      expect(steps.length).toBeGreaterThan(0);
      expect(steps.map((step) => step.order)).toEqual(steps.map((_, index) => index + 1));
      const phases = steps.map((step) => step.phase);
      expect(phases).toEqual([...phases].sort((a, b) => a - b));
    }
  });

  test("every step has a portal path and both languages", () => {
    for (const step of SETUP_STEPS) {
      expect(step.path).toMatch(/^\/portal\//);
      for (const text of [step.title, step.why, ...(step.skipLabel ? [step.skipLabel] : [])]) {
        expect(text.en.trim()).not.toBe("");
        // Arabic text, not a copy of the English.
        expect(text.ar).toMatch(/[؀-ۿ]/);
      }
    }
  });

  test("every step's group exists, has the same role, and gives the step its phase", () => {
    for (const step of SETUP_STEPS) {
      const group = findSetupGroup(step.group);
      expect({ step: step.id, group: group?.id }).toEqual({ step: step.id, group: step.group });
      expect({ step: step.id, role: group!.role }).toEqual({ step: step.id, role: step.role });
      expect(step.phase).toBe(group!.phase);
      expect(step.extra).toBe(group!.extra === true);
    }
  });

  test("groups: unique ids, a known phase, both languages; 2-6 steps (extras 1-6)", () => {
    expect(new Set(SETUP_GROUPS.map((group) => group.id)).size).toBe(SETUP_GROUPS.length);
    const phaseIds = SETUP_PHASES.map((phase) => phase.id);
    for (const group of SETUP_GROUPS) {
      expect(phaseIds).toContain(group.phase);
      for (const text of [group.title, group.groupSkip, group.shortcut?.label]) {
        if (!text) continue;
        expect(text.en.trim()).not.toBe("");
        expect(text.ar).toMatch(/[؀-ۿ]/);
      }
      const size = stepsOfGroup(group.id).length;
      const [min, max] = group.extra ? [1, 6] : [2, 6];
      expect({ group: group.id, fits: size >= min && size <= max }).toEqual({
        group: group.id,
        fits: true,
      });
      if (group.shortcut) {
        expect(group.shortcut.path).toMatch(/^\/portal\//);
        expect(findSetupStep(group.shortcut.afterStep)?.group).toBe(group.id);
      }
    }
  });

  test("phases are 1..5 with both languages", () => {
    expect(SETUP_PHASES.map((phase) => phase.id)).toEqual([1, 2, 3, 4, 5]);
    for (const phase of SETUP_PHASES) {
      for (const text of [phase.title, phase.summary]) {
        expect(text.en.trim()).not.toBe("");
        expect(text.ar).toMatch(/[؀-ۿ]/);
      }
    }
  });

  test("each role holds the permission its steps' pages need", () => {
    for (const step of SETUP_STEPS) {
      expect({
        step: step.id,
        held: ROLE_PERMISSIONS[step.role].includes(step.permission),
      }).toEqual({ step: step.id, held: true });
    }
  });

  test("the steps Import data walks through are the school admin's", () => {
    // apps/web setup-guide/queries.ts IMPORT_DATA_STEP_IDS.
    for (const id of ["students_parents", "teachers_staff", "login_slips"]) {
      expect(findSetupStep(id)?.role).toBe("ORG_ADMIN");
    }
  });

  test("subjects are the school admin's; the timetable is the principal's, on their own page", () => {
    expect(findSetupStep("subjects")?.role).toBe("ORG_ADMIN");
    const timetable = findSetupStep("timetable")!;
    expect(timetable.role).toBe("PRINCIPAL");
    expect(timetable.path).toMatch(/^\/portal\/principal\//);
    // The payment schedule step is gone: a payment plan is an invoice batch with due dates.
    expect(findSetupStep("instalments")).toBeUndefined();
    expect(findSetupStep("first_invoices")?.requires).not.toContain("instalments");
  });

  test("the school admin's steps come in the approved order", () => {
    expect(ids(stepsForRoles(["ORG_ADMIN"]).filter((step) => !step.extra))).toEqual([
      // Phase 1
      "school_profile",
      "academic_year",
      "principal_access",
      "finance_access",
      // Phase 2: staff before the grades (the structure import's teaching sheet needs teachers)
      "teachers_staff",
      "attendance_officers",
      "exam_system",
      "grades_sections",
      "subjects",
      "attendance_settings",
      "records",
      "students_parents",
      // Phase 3
      "tax_settings",
      "einvoicing",
      "sibling_discount",
      "late_fee_rule",
      "financial_hold",
      "student_ai_offer",
      // Phase 5
      "login_slips",
      "student_ai_optin",
      "first_announcement",
    ]);
    expect(ids(stepsOfGroup("admin_extras"))).toEqual([
      "alerts_parent_app",
      "extra_admin",
      "custom_lists",
    ]);
    // The year step says the year has to be started, not only created.
    expect(findSetupStep("academic_year")?.title.en).toBe("Create and start the school year");
  });

  test("the principal's steps come in the approved order", () => {
    expect(ids(stepsForRoles(["PRINCIPAL"]).filter((step) => !step.extra))).toEqual([
      "calendar_holidays",
      "lesson_plan_approvals",
      "grading_system",
      "weights",
      "report_card",
      "teacher_assignments",
      "homeroom_teachers",
      "coordinators",
      "external_exams",
      "graduation_requirements",
      "multi_year_results",
      "tawjihi_equivalency",
      "classes",
      "timetable",
      "grading_published",
      "exam_weeks",
      "evaluation_templates",
    ]);
    expect(findSetupGroup("principal_secondary")?.groupSkip?.en).toBe("We don't teach secondary");
  });

  test("finance: the bank first, then fees, billing, payroll and budgets", () => {
    expect(ids(stepsForRoles(["FINANCE"]).filter((step) => !step.extra))).toEqual([
      "bank_accounts",
      "petty_cash",
      "fee_structure",
      "discounts",
      "opening_balances",
      "student_ai_billing",
      "first_invoices",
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

  test("the invitation steps say what skipping them means", () => {
    expect(findSetupStep("principal_access")?.skipLabel?.en).toBe(
      "I'll do the principal's part myself",
    );
    expect(findSetupStep("finance_access")?.skipLabel?.en).toBe("I'll do the finance myself");
  });

  test("each new step says when it was added; the original steps do not", () => {
    const added = SETUP_STEPS.filter((step) => step.addedOn !== undefined).map((step) => step.id);
    expect(added.sort()).toEqual([...V2_STEPS, ...MONEY_STEPS].sort());
    for (const id of V2_STEPS) expect(findSetupStep(id)?.addedOn).toBe(GUIDE_V2_ADDED_ON);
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

describe("effectiveRoles", () => {
  test("the roles held, in SETUP_ROLES order", () => {
    expect(effectiveRoles(["FINANCE", "PARENT", "ORG_ADMIN"], [], [])).toEqual([
      { role: "ORG_ADMIN", coveredBy: null },
      { role: "FINANCE", coveredBy: null },
    ]);
  });

  test("a school admin who will do the finance themselves gets the finance list", () => {
    expect(effectiveRoles(["ORG_ADMIN"], [], ["finance_access"])).toEqual([
      { role: "ORG_ADMIN", coveredBy: null },
      { role: "FINANCE", coveredBy: "ORG_ADMIN" },
    ]);
    expect(effectiveRoles(["ORG_ADMIN"], [], ["principal_access", "finance_access"])).toEqual([
      { role: "ORG_ADMIN", coveredBy: null },
      { role: "PRINCIPAL", coveredBy: "ORG_ADMIN" },
      { role: "FINANCE", coveredBy: "ORG_ADMIN" },
    ]);
  });

  test("the cover stops once someone is invited, and never applies to anyone but the admin", () => {
    expect(effectiveRoles(["ORG_ADMIN"], ["finance_access"], ["finance_access"])).toEqual([
      { role: "ORG_ADMIN", coveredBy: null },
    ]);
    expect(effectiveRoles(["PRINCIPAL"], [], ["finance_access"])).toEqual([
      { role: "PRINCIPAL", coveredBy: null },
    ]);
    // Holding the role already: no cover needed.
    expect(effectiveRoles(["ORG_ADMIN", "FINANCE"], [], ["finance_access"])).toEqual([
      { role: "ORG_ADMIN", coveredBy: null },
      { role: "FINANCE", coveredBy: null },
    ]);
  });
});

describe("summarize", () => {
  test("statuses, counts, groups and the next step", () => {
    const [finance] = summarize(["bank_accounts", "first_invoices"], ["petty_cash"], ["FINANCE"]);
    expect(finance!.role).toBe("FINANCE");
    expect(finance!.coveredBy).toBeNull();
    expect(finance!.steps.map((step) => [step.id, step.status])).toEqual([
      ["bank_accounts", "done"],
      ["petty_cash", "skipped"],
      ["fee_structure", "todo"],
      ["discounts", "todo"],
      ["opening_balances", "todo"],
      ["student_ai_billing", "todo"],
      ["first_invoices", "done"],
      ["payroll_setup", "todo"],
      ["budgets", "todo"],
      ["payslip_settings", "todo"],
    ]);
    expect(finance!.done).toBe(2);
    expect(finance!.skipped).toBe(1);
    // The extra (payslip settings) is not counted.
    expect(finance!.total).toBe(9);
    expect(finance!.complete).toBe(false);
    expect(
      finance!.groups.map((group) => [group.id, group.phase, group.done, group.total]),
    ).toEqual([
      ["finance_bank", 2, 1, 2],
      ["finance_fees", 3, 0, 3],
      ["finance_billing", 4, 1, 2],
      ["finance_payroll", 5, 0, 2],
      ["finance_extras", 5, 0, 0],
    ]);
    const bank = finance!.groups[0]!;
    expect(bank.complete).toBe(true);
    expect(bank.title.en).toBe("Bank and cash");
    // Fees wait on the school admin's grades, Student AI on the admin's offer and payroll on the
    // teachers: the budget is the first step with nothing to wait on.
    expect(finance!.nextStep?.id).toBe("budgets");
  });

  test("done wins over a skip, and a skip of a required step is ignored", () => {
    const [principal] = summarize(["coordinators"], ["coordinators", "weights"], ["PRINCIPAL"]);
    const status = new Map(principal!.steps.map((step) => [step.id, step.status]));
    expect(status.get("coordinators")).toBe("done");
    expect(status.get("weights")).toBe("todo");
    expect(principal!.skipped).toBe(0);
  });

  test("not-applicable steps leave the list and the total; an emptied group leaves too", () => {
    const secondary = ids(stepsOfGroup("principal_secondary"));
    const [principal] = summarize([], [], ["PRINCIPAL"], { notApplicableIds: secondary });
    for (const id of secondary) expect(ids(principal!.steps)).not.toContain(id);
    expect(principal!.groups.map((group) => group.id)).not.toContain("principal_secondary");
    expect(principal!.total).toBe(13);

    const [finance] = summarize([], [], ["FINANCE"], { notApplicableIds: ["student_ai_billing"] });
    expect(ids(finance!.steps)).not.toContain("student_ai_billing");
    expect(finance!.total).toBe(8);
  });

  test("a list of only done and skipped steps is complete; extras do not hold it back", () => {
    const counted = stepsForRoles(["PRINCIPAL"]).filter((step) => !step.extra);
    const required = ids(counted.filter((step) => !step.skippable));
    const optional = ids(counted.filter((step) => step.skippable));
    const [principal] = summarize(required, optional, ["PRINCIPAL"]);
    expect(principal!.complete).toBe(true);
    expect(principal!.nextStep).toBeNull();
    expect(principal!.done + principal!.skipped).toBe(principal!.total);
    // The extras are still listed, still to do.
    expect(principal!.steps.filter((step) => step.extra && step.status === "todo")).toHaveLength(4);
  });

  test("extras never become the next step", () => {
    const counted = stepsForRoles(["ORG_ADMIN"]).filter((step) => !step.extra);
    const [admin] = summarize(ids(counted), [], ["ORG_ADMIN"]);
    expect(admin!.complete).toBe(true);
    expect(admin!.nextStep).toBeNull();
    expect(totals([admin!]).nextStep).toBeNull();
  });

  test("sections follow SETUP_ROLES order; unknown ids and roles are ignored", () => {
    const sections = summarize(["not_a_step"], ["also_not"], ["FINANCE", "PARENT", "ORG_ADMIN"]);
    expect(sections.map((section) => section.role)).toEqual(["ORG_ADMIN", "FINANCE"]);
    expect(sections.every((section) => section.done === 0 && section.skipped === 0)).toBe(true);
  });

  test("a school admin who skipped finance_access gets the finance groups, marked covered", () => {
    const sections = summarize([], ["finance_access"], ["ORG_ADMIN"]);
    expect(sections.map((section) => [section.role, section.coveredBy])).toEqual([
      ["ORG_ADMIN", null],
      ["FINANCE", "ORG_ADMIN"],
    ]);
    expect(sections[1]!.groups.map((group) => group.id)).toContain("finance_fees");
    // Not when the guide is read without the cover (reminders for a school older than guide v2).
    expect(
      summarize([], ["finance_access"], ["ORG_ADMIN"], { coverRoles: false }).map(
        (section) => section.role,
      ),
    ).toEqual(["ORG_ADMIN"]);
  });

  test("the quick setup shortcut sits on the grades group, after the exam system", () => {
    const [admin] = summarize([], [], ["ORG_ADMIN"]);
    const academic = admin!.groups.find((group) => group.id === "admin_academic")!;
    expect(academic.shortcut?.afterStep).toBe("exam_system");
    expect(academic.shortcut?.path).toBe("/portal/principal/academic-setup?quickSetup=1");
  });

  test("the classes step opens Create from teacher assignments, and says it is one click", () => {
    const classes = findSetupStep("classes")!;
    expect(classes.path).toBe("/portal/principal/classes?create=assignments");
    expect(classes.why.en).toContain("one click");
    expect(classes.why.ar).toContain("نقرة واحدة");
  });
});

describe("phaseProgress", () => {
  test("covers all three roles whoever asks, and the current phase is the lowest unfinished", () => {
    const { phases, currentPhase } = phaseProgress([], []);
    expect(phases.map((phase) => phase.id)).toEqual([1, 2, 3, 4, 5]);
    expect(phases[0]!.roles.map((role) => [role.role, role.total])).toEqual([
      ["ORG_ADMIN", 4],
      ["PRINCIPAL", 0],
      ["FINANCE", 0],
    ]);
    expect(currentPhase).toBe(1);

    const phaseOne = ["school_profile", "academic_year", "principal_access", "finance_access"];
    const after = phaseProgress(phaseOne, []);
    expect(after.phases[0]!.complete).toBe(true);
    expect(after.currentPhase).toBe(2);
  });

  test("extras and not-applicable steps are not counted; all done is no current phase", () => {
    const counted = SETUP_STEPS.filter((step) => !step.extra);
    const { phases, currentPhase } = phaseProgress(ids(counted), []);
    expect(currentPhase).toBeNull();
    expect(phases[4]!.roles.find((role) => role.role === "FINANCE")!.total).toBe(2);
    const without = phaseProgress([], [], { notApplicableIds: ["payroll_setup"] });
    expect(without.phases[4]!.roles.find((role) => role.role === "FINANCE")!.total).toBe(1);
  });
});

describe("stepsAddedAfter", () => {
  test("a school created before the money steps were added: those and the v2 steps", () => {
    expect(stepsAddedAfter(new Date("2026-11-30T09:00:00Z")).sort()).toEqual(
      [...MONEY_STEPS, ...V2_STEPS].sort(),
    );
  });

  test("a school created after the money steps but before guide v2: just the v2 steps", () => {
    expect(stepsAddedAfter(new Date("2026-12-18T00:00:00Z")).sort()).toEqual([...V2_STEPS].sort());
  });

  test("a school created on or after guide v2 shipped: none", () => {
    expect(stepsAddedAfter(new Date(`${GUIDE_V2_ADDED_ON}T00:00:00Z`))).toEqual([]);
    expect(stepsAddedAfter(new Date("2027-03-01T00:00:00Z"))).toEqual([]);
  });

  test("a school that finished the checklist it started with stays complete for its emails", () => {
    const original = (role: "ORG_ADMIN" | "FINANCE") =>
      ids(stepsForRoles([role]).filter((step) => step.addedOn === undefined));
    const done = [...original("ORG_ADMIN"), ...original("FINANCE")];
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
  test("adds the sections up; the next step is the lowest phase, then role order", () => {
    const sections = summarize(["school_profile"], [], ["ORG_ADMIN", "FINANCE"]);
    const all = totals(sections);
    expect(all.done).toBe(1);
    expect(all.total).toBe(sections[0]!.total + sections[1]!.total);
    expect(all.nextStep?.id).toBe("academic_year");
    expect(totals([]).complete).toBe(true);

    // Phase 1 finished: finance's bank (phase 2) comes before the admin's money rules (phase 3)
    // only if the admin has nothing free in phase 2 -- here the admin's staff step is free.
    const phaseOne = ["school_profile", "academic_year", "principal_access", "finance_access"];
    expect(totals(summarize(phaseOne, [], ["ORG_ADMIN", "FINANCE"])).nextStep?.id).toBe(
      "teachers_staff",
    );
    // A finance officer alone with the admin's phase 2 left: the bank is their next step.
    expect(totals(summarize(phaseOne, [], ["FINANCE"])).nextStep?.id).toBe("bank_accounts");
  });

  test("a later role's lower phase wins over an earlier role's higher phase", () => {
    // The admin has only phase 3 and later left; finance still has its phase 2 bank.
    const adminUpToTwo = ids(
      stepsForRoles(["ORG_ADMIN"]).filter((step) => step.phase <= 2 && !step.extra),
    );
    const next = totals(summarize(adminUpToTwo, [], ["ORG_ADMIN", "FINANCE"])).nextStep;
    expect(next?.id).toBe("bank_accounts");
  });
});

describe("prerequisites", () => {
  test("every prerequisite is a real step: earlier on the same list, in an earlier phase on another", () => {
    for (const step of SETUP_STEPS) {
      for (const id of step.requires ?? []) {
        const required = findSetupStep(id);
        expect(required, `${step.id} requires unknown ${id}`).toBeDefined();
        expect(id).not.toBe(step.id);
        expect(required!.extra).toBe(false);
        if (required!.role === step.role) {
          expect({ step: step.id, id, earlier: required!.order < step.order }).toEqual({
            step: step.id,
            id,
            earlier: true,
          });
        } else {
          expect({ step: step.id, id, earlierPhase: required!.phase < step.phase }).toEqual({
            step: step.id,
            id,
            earlierPhase: true,
          });
        }
      }
    }
  });

  test("no step waits on another in a circle", () => {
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
    expect(ids(byId.get("grades_sections")!.waitingOn)).toEqual(["academic_year"]);
    expect(ids(byId.get("students_parents")!.waitingOn)).toEqual(["grades_sections"]);
    // Done steps and steps with nothing left to wait on wait on nothing.
    expect(byId.get("school_profile")!.waitingOn).toEqual([]);
    expect(byId.get("academic_year")!.waitingOn).toEqual([]);
    expect(admin!.nextStep?.id).toBe("academic_year");
  });

  test("the next step is never one that waits on another step", () => {
    const [principal] = summarize(["academic_year"], [], ["PRINCIPAL"]);
    // Weights wait on the admin's subjects; the scale and the report card do not.
    const weights = principal!.steps.find((step) => step.id === "weights")!;
    expect(ids(weights.waitingOn)).toEqual(["subjects", "grading_system"]);
    expect(principal!.nextStep?.id).toBe("calendar_holidays");
  });

  test("a prerequisite marked not needed or not applying holds nothing back", () => {
    const ready = [
      "fee_structure",
      "student_ai_billing",
      "students_parents",
      "bank_accounts",
      "tax_settings",
      "sibling_discount",
    ];
    const [finance] = summarize(ready, ["discounts", "opening_balances"], ["FINANCE"], {
      notApplicableIds: ["einvoicing"],
    });
    const invoices = finance!.steps.find((step) => step.id === "first_invoices")!;
    expect(invoices.waitingOn).toEqual([]);
  });

  test("a list whose every step left waits on another role is not complete and has no next step", () => {
    const blocked = summarize(
      ["bank_accounts"],
      ["petty_cash", "payroll_setup", "budgets"],
      ["FINANCE"],
    )[0]!;
    expect(blocked.complete).toBe(false);
    expect(blocked.nextStep).toBeNull();
    expect(totals([blocked]).complete).toBe(false);
  });
});
