// eslint-disable-next-line import-x/no-unresolved -- "bun:test" is a virtual Bun built-in with no resolvable file path
import { describe, expect, test } from "bun:test";

import { createNotificationLanguageSaver } from "./NotificationLanguageSync";

import type { Locale } from "./config";

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

describe("the notification language save", () => {
  test("sends the person's language once, and again when it or the person changes", async () => {
    const sent: Locale[] = [];
    const saveOnce = createNotificationLanguageSaver(async (language) => {
      sent.push(language);
      return true;
    });

    saveOnce("u1", "ar");
    saveOnce("u1", "ar");
    saveOnce("u1", "en");
    saveOnce("u2", "en");
    await settle();

    expect(sent).toEqual(["ar", "en", "en"]);
  });

  test("sends nothing without a signed-in person", async () => {
    const sent: Locale[] = [];
    const saveOnce = createNotificationLanguageSaver(async (language) => {
      sent.push(language);
      return true;
    });

    saveOnce(null, "ar");
    await settle();

    expect(sent).toEqual([]);
  });

  test("a failed save is sent again next time", async () => {
    let fail = true;
    const sent: Locale[] = [];
    const saveOnce = createNotificationLanguageSaver(async (language) => {
      sent.push(language);
      if (fail) {
        fail = false;
        return false;
      }
      return true;
    });

    saveOnce("u1", "ar");
    await settle();
    saveOnce("u1", "ar");
    await settle();
    saveOnce("u1", "ar");
    await settle();

    expect(sent).toEqual(["ar", "ar"]);
  });
});
