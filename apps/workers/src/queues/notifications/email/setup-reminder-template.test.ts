// eslint-disable-next-line import-x/no-unresolved -- "bun:test" is a virtual Bun built-in with no resolvable file path
import { describe, expect, test } from "bun:test";

import { renderSetupReminderEmail } from "./templates";

import type { SetupReminderEmailData } from "./templates";

/**
 * The guided-setup reminder (000274) in English and Arabic: progress, the next step and why, a
 * button to it, the whole guide, and the unsubscribe link. Snapshots pin the full copy.
 */

const base: SetupReminderEmailData = {
  locale: "en",
  schoolName: "Amman Academy",
  doneCount: 4,
  totalCount: 10,
  nextStepTitle: "Add grades and sections",
  nextStepWhy: "Students, timetables and marks are organised by section.",
  nextStepUrl: "https://app.studafy.test/portal/principal/sections",
  guideUrl: "https://app.studafy.test/portal/setup",
  unsubscribeUrl: `https://app.studafy.test/setup-reminders/unsubscribe#token=${"a".repeat(64)}`,
};

const arabic: SetupReminderEmailData = {
  ...base,
  locale: "ar",
  nextStepTitle: "أضف الصفوف والشُّعب",
  nextStepWhy: "يُنظَّم الطلبة والجداول والعلامات حسب الشُّعب.",
};

describe("renderSetupReminderEmail", () => {
  for (const data of [base, arabic]) {
    test(`${data.locale}`, () => {
      const email = renderSetupReminderEmail(data);
      expect(email).toMatchSnapshot();
      for (const body of [email.text, email.html]) {
        expect(body).toContain(data.nextStepTitle!);
        expect(body).toContain(data.nextStepWhy!);
        expect(body).toContain(data.nextStepUrl);
        expect(body).toContain(data.guideUrl);
        expect(body).toContain(data.unsubscribeUrl);
      }
    });
  }

  test("says how far along the person is, and offers to stop", () => {
    const email = renderSetupReminderEmail(base);
    expect(email.subject).toBe("You're 4 of 10 done with setting up Amman Academy on Studafy");
    expect(email.text).toStartWith("Hi,\n");
    expect(email.text).toContain("Next step: Add grades and sections");
    expect(email.text).toContain(`Don't want these? Stop setup reminders: ${base.unsubscribeUrl}`);
    expect(email.html).toContain(`href="${base.unsubscribeUrl}"`);
    expect(email.html).toContain(`href="${base.nextStepUrl}"`);
  });

  test("Arabic is right-to-left and in Arabic throughout", () => {
    const email = renderSetupReminderEmail(arabic);
    expect(email.html).toContain('dir="rtl"');
    expect(email.subject).toBe("إعداد Amman Academy على Studafy: أنجزتم 4 من 10");
    expect(email.text).toContain("أنجزتم 4 من أصل 10 من خطوات إعداد Amman Academy على Studafy");
    expect(email.text).toContain("إيقاف تذكيرات الإعداد");
    expect(email.text).not.toContain("Next step");
  });

  test("greets the person by name when known", () => {
    expect(renderSetupReminderEmail({ ...base, recipientName: "Rania" }).text).toStartWith(
      "Hi Rania,\n",
    );
    expect(renderSetupReminderEmail({ ...arabic, recipientName: "رانيا" }).text).toStartWith(
      "مرحبًا رانيا،\n",
    );
  });

  test("without a next step, the button opens the guide", () => {
    const email = renderSetupReminderEmail({
      ...base,
      nextStepTitle: null,
      nextStepWhy: null,
      nextStepUrl: base.guideUrl,
    });
    expect(email.text).not.toContain("Next step");
    expect(email.text).toContain(`Open the setup guide: ${base.guideUrl}`);
    expect(email.html).toContain(`href="${base.guideUrl}"`);
  });

  test("escapes what it prints in the HTML", () => {
    const email = renderSetupReminderEmail({ ...base, schoolName: "<b>Hill</b> & Co" });
    expect(email.html).not.toContain("<b>Hill</b>");
    expect(email.html).toContain("&lt;b&gt;Hill&lt;/b&gt; &amp; Co");
  });
});

describe("Gmail dark mode", () => {
  test("navy survives Gmail app inversion", () => {
    const { html } = renderSetupReminderEmail(base);
    // Gmail's apps invert background colours but not background images.
    expect(html).toContain("background-image:linear-gradient(#161551,#161551)");
    // The blend rules need a real <head> and the `body` class Gmail rewrites into `u + .body`.
    expect(html.startsWith("<!DOCTYPE html>")).toBe(true);
    expect(html).toContain('<body class="body"');
    expect(html).toContain("u + .body .gmail-screen");
    expect(html).toContain(
      '<span class="gmail-screen"><span class="gmail-difference">Open the next step</span></span>',
    );
  });
});
