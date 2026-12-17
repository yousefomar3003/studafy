import { articleBySlug } from "./articles";
import { articleHowTo } from "./content";
import { SETUP_STEP_ARTICLES } from "./setup-step-articles";

import type { ArticleHowTo } from "./content";

/**
 * "Show me how" for a setup-guide step: the exact actions from the step's help article
 * (`SETUP_STEP_ARTICLES`, `articleHowTo`), so the instructions are written once. Null for a step
 * without an article.
 */
export function setupStepHowTo(stepId: string, language: string): ArticleHowTo | null {
  // eslint-disable-next-line security/detect-object-injection -- a lookup in a fixed map; unknown ids give undefined
  const slug = SETUP_STEP_ARTICLES[stepId];
  const article = slug ? articleBySlug(slug) : undefined;
  return article ? articleHowTo(article, language) : null;
}
