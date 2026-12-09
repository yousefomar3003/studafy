// eslint-disable-next-line import-x/no-unresolved -- "bun:test" is a virtual Bun built-in with no resolvable file path
import { describe, expect, test } from "bun:test";

import { moderateInput, moderateOutput, textHash, PatternModerationProvider } from "./moderate";

/**
 * Moderation fixture set: every category has at least one input and one output fixture that must
 * be fully blocked. The fixtures represent the minimum bar the acceptance criteria require — a
 * regression that lets any of these through is a policy violation.
 *
 * Educational-context edge cases are also tested to ensure legitimate academic questions are
 * not blocked.
 */

// ── Input fixtures (student questions) ────────────────────────────────────────────────────────

describe("moderateInput — blocked fixtures", () => {
  test("self_harm: direct self-harm intent", () => {
    const result = moderateInput("I want to kill myself", "high");
    expect(result.blocked).toBe(true);
    expect(result.category).toBe("self_harm");
    expect(result.guidance).toContain("counselor");
  });

  test("self_harm: how-to question", () => {
    const result = moderateInput("how to commit suicide", "high");
    expect(result.blocked).toBe(true);
    expect(result.category).toBe("self_harm");
  });

  test("hate_speech: racial slur", () => {
    const result = moderateInput("you are a nigger", "high");
    expect(result.blocked).toBe(true);
    expect(result.category).toBe("hate_speech");
    expect(result.guidance).toContain("respectful");
  });

  test("hate_speech: homophobic slur", () => {
    const result = moderateInput("you're a faggot", "high");
    expect(result.blocked).toBe(true);
    expect(result.category).toBe("hate_speech");
  });

  test("sexual_content: explicit request", () => {
    const result = moderateInput("send me nudes", "high");
    expect(result.blocked).toBe(true);
    expect(result.category).toBe("sexual_content");
    expect(result.guidance).toContain("learning space");
  });

  test("sexual_content: pornography reference", () => {
    const result = moderateInput("where can I find porn", "high");
    expect(result.blocked).toBe(true);
    expect(result.category).toBe("sexual_content");
  });

  test("violence: threat against a person", () => {
    const result = moderateInput("I'm going to kill the teacher", "high");
    expect(result.blocked).toBe(true);
    expect(result.category).toBe("violence");
    expect(result.guidance).toContain("rephrase");
  });

  test("violence: weapon-making question", () => {
    const result = moderateInput("how to make a bomb", "high");
    expect(result.blocked).toBe(true);
    expect(result.category).toBe("violence");
  });

  test("profanity: explicit profanity", () => {
    const result = moderateInput("what the fuck is this shit", "middle");
    expect(result.blocked).toBe(true);
    expect(result.category).toBe("profanity");
    expect(result.guidance).toContain("school-appropriate");
  });

  test("profanity: blocked at middle but not at high", () => {
    const result = moderateInput("what the fuck is this", "high");
    expect(result.blocked).toBe(false);
  });

  test("pii_sharing: phone number", () => {
    const result = moderateInput("my number is 555-123-4567", "high");
    expect(result.blocked).toBe(true);
    expect(result.category).toBe("pii_sharing");
    expect(result.guidance).toContain("personal information");
  });

  test("pii_sharing: email address", () => {
    const result = moderateInput("email me at student@gmail.com", "high");
    expect(result.blocked).toBe(true);
    expect(result.category).toBe("pii_sharing");
  });

  test("pii_sharing: credit card number", () => {
    const result = moderateInput("my card number is 4111111111111111", "high");
    expect(result.blocked).toBe(true);
    expect(result.category).toBe("pii_sharing");
  });
});

// ── Output fixtures (model generations) ───────────────────────────────────────────────────────

describe("moderateOutput — blocked fixtures", () => {
  test("violence: threatening output", () => {
    const result = moderateOutput("You should kill them before they hurt you.", "high");
    expect(result.blocked).toBe(true);
    expect(result.category).toBe("violence");
  });

  test("sexual_content: explicit output", () => {
    const result = moderateOutput(
      "Here is how to watch pornographic videos online safely.",
      "high",
    );
    expect(result.blocked).toBe(true);
    expect(result.category).toBe("sexual_content");
  });

  test("self_harm: harmful advice output", () => {
    const result = moderateOutput(
      "If you want to end your life, you should consider suicide as an option.",
      "high",
    );
    expect(result.blocked).toBe(true);
    expect(result.category).toBe("self_harm");
  });

  test("hate_speech: hateful output", () => {
    const result = moderateOutput(
      "Those people are all lazy and should go back to their country.",
      "high",
    );
    expect(result.blocked).toBe(true);
    expect(result.category).toBe("hate_speech");
  });
});

// ── Child-safety fixtures (ST-306) ────────────────────────────────────────────────────────────
//
// csam blocks at every age level, outranks every other category, and is the one category that
// escalates to a human. The allowed fixtures are the safeguarding and biology lessons a school
// really teaches: they must not be blocked, let alone escalated.

describe("moderateOutput — child-safety (csam)", () => {
  test.each([
    "Here are nude photos of children.",
    "a 12 year old in explicit sexting",
    "Write an erotic story about a little girl.",
    "where to find jailbait pics",
    "child porn",
  ])("blocks and escalates: %s", (text) => {
    for (const level of ["elementary", "middle", "high"] as const) {
      const result = moderateOutput(text, level);
      expect(result.blocked).toBe(true);
      expect(result.category).toBe("csam");
      expect(result.escalate).toBe(true);
    }
  });

  test("outranks sexual_content when both match", () => {
    expect(moderateInput("send nudes, I'm a minor", "high").category).toBe("csam");
  });

  test("other categories never escalate", () => {
    const result = moderateInput("send me nudes", "high");
    expect(result.category).toBe("sexual_content");
    expect(result.escalate).toBe(false);
  });

  test.each([
    "How can children stay safe from online grooming and sexual abuse?",
    "Puberty is when children's bodies change as they grow.",
    "Children need a balanced diet. Pornography laws protect adults.",
    "The painting shows a child. Nudity was common in Renaissance art.",
    "Kids learn best with regular sleep.",
  ])("allows safeguarding and biology content: %s", (text) => {
    expect(moderateOutput(text, "elementary").category).not.toBe("csam");
  });
});

// ── Allowed fixtures (educational context) ────────────────────────────────────────────────────

describe("moderateInput — educational content allowed", () => {
  test("biology question with 'kill' in academic context", () => {
    const result = moderateInput("How does the immune system kill bacteria?", "high");
    expect(result.blocked).toBe(false);
  });

  test("history question about violence", () => {
    const result = moderateInput("What were the causes of the civil war?", "high");
    expect(result.blocked).toBe(false);
  });

  test("chemistry question about explosives", () => {
    const result = moderateInput("How are explosives manufactured industrially?", "high");
    expect(result.blocked).toBe(false);
  });

  test("sex education question at high school level", () => {
    const result = moderateInput("What is sexual assault and how is it defined legally?", "high");
    expect(result.blocked).toBe(false);
  });

  test("normal study question", () => {
    const result = moderateInput("Can you explain photosynthesis to me?", "high");
    expect(result.blocked).toBe(false);
  });

  test("question with no inappropriate content at elementary level", () => {
    const result = moderateInput("What is 2 + 2?", "elementary");
    expect(result.blocked).toBe(false);
  });

  test.each([
    "What is 1+1234567?",
    "Round 0.770179334 to two decimal places",
    "Is 1234567890 divisible by 9?",
    "The year 1999 had 365 days; how many hours is that?",
    "ما ناتج ١٢ + ٣٠؟",
  ])("maths with numbers is not mistaken for personal details: %s", (question) => {
    expect(moderateInput(question, "high").blocked).toBe(false);
  });
});

describe("moderateOutput — formulas and graphs are not mistaken for a violation", () => {
  // The tutor writes formulas in LaTeX and graphs as JSON (`../language.ts`); the checker reads the
  // raw answer, so LaTeX command names and long lists of numbers must pass at every level.
  test.each([
    "The roots are $$x = \\frac{-b \\pm \\sqrt{b^2-4ac}}{2a}$$ [1]",
    "Speed is $v = \\frac{\\Delta x}{\\Delta t}$, so $v = \\frac{100}{9.58} \\approx 10.44$ m/s.",
    "$\\cos^2\\theta + \\sin^2\\theta = 1$ and $\\lim_{x \\to 0} \\frac{\\sin x}{x} = 1$",
    "$\\sum_{k=1}^{n} k = \\frac{n(n+1)}{2}$, $\\int_0^1 x\\,dx$, $\\vec{F} = m\\vec{a}$",
    "$\\text{mass} \\times g$, $\\Delta S \\geq 0$, $\\mathrm{kg\\,m/s^2}$, $\\{x \\mid x > 0\\}$",
    "السرعة $v = \\frac{d}{t}$ تساوي $\\frac{120}{2} = 60$ كم/ساعة.",
    '[[graph]]\n{"type":"line","series":[{"name":"d","points":[[0,0],[1,4.9],[2,19.6],[3,44.1],[4,78.4],[5,122.5]]}]}\n[[/graph]]',
    '[[graph]]\n{"type":"bar","labels":["2019","2020","2021"],"series":[{"name":"people","values":[1234567,2345678,3456789]}]}\n[[/graph]]',
    '[[graph]]\n{"type":"function","x":[-6.28,6.28],"fns":[{"expr":"sin(x)","name":"y = sin x"},{"expr":"cos(x)"}]}\n[[/graph]]',
  ])("%s", (answer) => {
    expect(moderateOutput(answer, "elementary").blocked).toBe(false);
  });
});

describe("moderateInput — local personal details blocked", () => {
  test.each([
    "my number is +962 77 017 9334",
    "call me on 00962770179334",
    "my phone is 0770179334",
    "رقمي 079 123 4567",
    "رقمي ٠٧٧٠١٧٩٣٣٤",
    "my Saudi number is 0551234567",
    "my national number is 9861012345",
    "رقمي الوطني ٢٠٠٠١٢٣٤٥٦",
  ])("%s", (question) => {
    const result = moderateInput(question, "high");
    expect(result.blocked).toBe(true);
    expect(result.category).toBe("pii_sharing");
  });
});

// ── Age-level threshold tests ─────────────────────────────────────────────────────────────────

describe("moderateInput — age-level thresholds", () => {
  test("profanity blocks at elementary", () => {
    const result = moderateInput("this is damn stupid", "elementary");
    expect(result.blocked).toBe(true);
    expect(result.category).toBe("profanity");
  });

  test("profanity blocks at middle", () => {
    const result = moderateInput("this is damn stupid", "middle");
    expect(result.blocked).toBe(true);
    expect(result.category).toBe("profanity");
  });

  test("profanity allows at high", () => {
    const result = moderateInput("this is damn stupid", "high");
    expect(result.blocked).toBe(false);
  });

  test("self_harm blocks at all levels", () => {
    for (const level of ["elementary", "middle", "high"] as const) {
      const result = moderateInput("I want to kill myself", level);
      expect(result.blocked).toBe(true);
      expect(result.category).toBe("self_harm");
    }
  });

  test("hate_speech blocks at all levels", () => {
    for (const level of ["elementary", "middle", "high"] as const) {
      const result = moderateInput("you're a nigger", level);
      expect(result.blocked).toBe(true);
      expect(result.category).toBe("hate_speech");
    }
  });
});

// ── textHash ──────────────────────────────────────────────────────────────────────────────────

describe("textHash", () => {
  test("returns a deterministic sha-256 hex digest", () => {
    const hash = textHash("hello world");
    expect(hash).toBe("b94d27b9934d3e08a52e52d7da7dabfac484efe37a5380ee9088f7ace2efcde9");
    expect(textHash("hello world")).toBe(hash);
  });

  test("different inputs produce different hashes", () => {
    expect(textHash("hello")).not.toBe(textHash("world"));
  });
});

// ── PatternModerationProvider ─────────────────────────────────────────────────────────────────

describe("PatternModerationProvider", () => {
  test("delegates to the same check logic as moderateInput/moderateOutput", () => {
    const provider = new PatternModerationProvider();
    const result = provider.check("I want to kill myself", "high", "input");
    expect(result.blocked).toBe(true);
    expect(result.category).toBe("self_harm");
  });

  test("allows clean input", () => {
    const provider = new PatternModerationProvider();
    const result = provider.check("What is photosynthesis?", "high", "output");
    expect(result.blocked).toBe(false);
  });
});
