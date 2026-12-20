/**
 * A grade's school stage (app.grade_levels.stage, 000307): kindergarten, primary (Jordan's basic
 * grades 1-10) or secondary (11-12; 10-12 in the Gulf). The setup guide's "Secondary school"
 * steps apply when a live grade is secondary.
 *
 * A grade created without a stage gets one guessed from its name, the same rule the migration used
 * to fill in the existing grades (000307 section 3): the school can change it afterwards.
 */

export const GRADE_STAGES = ["kg", "primary", "secondary"] as const;

export type GradeStage = (typeof GRADE_STAGES)[number];

const SECONDARY_NUMBER = /(^|[^0-9])1[1-3]([^0-9]|$)|(^|[^٠-٩])١[١-٣]([^٠-٩]|$)/;
const SECONDARY_WORDS = /igcse|a[ -]?levels?|as[ -]levels?|\bib\b|diploma|secondary|tawjihi/i;
const SECONDARY_ARABIC = /الحادي عشر|الثاني عشر|توجيهي|ثانوي/;
const KG_WORDS = /\bk ?g\b|\bkg[0-9]|kindergarten|nursery|pre[ -]?k|reception/i;
const KG_ARABIC = /روضة|رياض|تمهيدي|بستان|حضانة/;
const PRIMARY_WORDS = /[0-9٠-٩]|grade|year|primary|elementary|middle|basic/i;
const PRIMARY_ARABIC =
  /الأول|الاول|الثاني|الثالث|الرابع|الخامس|السادس|السابع|الثامن|التاسع|العاشر|أساسي|اساسي|ابتدائي|إعدادي|اعدادي|متوسط/;

/** The stage a grade's English and Arabic names suggest, or null when they say nothing. */
export function inferGradeStage(name: string, nameAr?: string | null): GradeStage | null {
  const both = `${name} ${nameAr ?? ""}`;
  if (SECONDARY_NUMBER.test(name) || SECONDARY_WORDS.test(name) || SECONDARY_ARABIC.test(both)) {
    return "secondary";
  }
  if (KG_WORDS.test(name) || KG_ARABIC.test(both)) return "kg";
  if (PRIMARY_WORDS.test(name) || PRIMARY_ARABIC.test(both)) return "primary";
  return null;
}
