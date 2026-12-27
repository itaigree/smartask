import type { Category } from '../types.ts';
import { rulesCategorizer, rulesCanRead, type RuleInput } from './rules.ts';

export interface CategorySignal {
  category: Category;
  /** 0–1. Low confidence is what a future UI would use to ask for a confirmation. */
  confidence: number;
  reason: string;
  /**
   * Which classifier actually produced this answer. The UI shows it, because
   * "Inbox from Gemini" and "Inbox because Gemini failed" need different fixes.
   */
  source?: 'rules' | 'gemini';
  /** Set when an AI classifier was tried and the rules answered instead. */
  fallbackReason?: string;
  /**
   * True when no existing category fitted and the classifier named a new one.
   * The category is not in the user's list yet; saving the task adds it.
   */
  created?: boolean;
  /**
   * Structure an AI found that the local parser could not, such as a date in
   * words it does not read. Already validated by the classifier; capture only
   * uses it to fill gaps.
   */
  extracted?: {
    /** `YYYY-MM-DD`, or null when the task names no date. */
    due: string | null;
    /** The title with the date words removed; null when it failed validation. */
    title: string | null;
  };
}

/**
 * The seam between the app and whatever decides a category.
 *
 * PLAN.md decision 3: swapping keyword rules for a Claude-backed categorizer
 * means adding one file and changing `getCategorizer()` — nothing else in the
 * app imports `rules.ts` directly.
 */
export interface Categorizer {
  name: string;
  categorize(input: RuleInput): Promise<CategorySignal>;
}

export type { RuleInput };
export { rulesCanRead };

/**
 * A categorizer that is told the user's categories on every call, read at call
 * time — so `@research` names a Research category created a moment ago.
 */
export function withCategories(
  categorizer: Categorizer,
  getCategories: () => readonly string[],
): Categorizer {
  return {
    name: categorizer.name,
    categorize: (input) =>
      categorizer.categorize({ ...input, categories: input.categories ?? getCategories() }),
  };
}

let cached: Categorizer | null = null;

export function getCategorizer(): Categorizer {
  if (cached) return cached;
  // The default is the keyword rules. Gemini, when the user adds a key, is
  // built in App.tsx (createGeminiCategorizer) with these rules as its fallback.
  cached = rulesCategorizer;
  return cached;
}

/** Test seam: force a specific implementation. */
export function setCategorizer(next: Categorizer | null): void {
  cached = next;
}
