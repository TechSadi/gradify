import type { MatchRules } from '../schemas/question';

/**
 * Everything except raised and lowered characters. NFKC would turn 10⁵ into 105 and x² into x2,
 * which are different answers.
 */
const NOT_RAISED_OR_LOWERED =
  /[^\u00aa\u00b2\u00b3\u00b9\u00ba\u02b0-\u02b8\u02e0-\u02e4\u1d2c-\u1d6a\u1d78\u1d9b-\u1dbf\u2070-\u209c\u2c7c\u2c7d]+/g;
const COMBINING_ACCENTS = /[\u0300-\u036f]/g;
const PUNCTUATION = /[.,;:!?'"()]/g;

/**
 * Puts a typed answer in the form used to compare it (docs/ARCHITECTURE.md, Grading).
 * Two answers match when their normalized forms are equal and not empty.
 */
export function normalize(text: string, rules: Readonly<MatchRules>): string {
  let result = text
    // Phones type curly quotes on their own.
    .replace(/[‘’‚‛]/g, "'")
    .replace(/[“”„‟]/g, '"')
    .replace(NOT_RAISED_OR_LOWERED, (run) => run.normalize('NFKC'));
  if (!rules.caseSensitive) result = result.toLowerCase();
  if (rules.ignoreAccents) result = result.normalize('NFD').replace(COMBINING_ACCENTS, '');
  if (rules.ignorePunctuation) result = result.replace(PUNCTUATION, '');
  return collapseSpaces(result);
}

/** One space between words, none around them, and one way to write each accented letter. */
export function collapseSpaces(text: string): string {
  return text.normalize('NFC').replace(/\s+/g, ' ').trim();
}
