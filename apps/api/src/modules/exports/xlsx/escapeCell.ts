/** What a spreadsheet may read as the start of a formula (docs/SECURITY.md, output encoding). */
const FORMULA_START = /^[=+\-@\t\r]/;

/**
 * Text that a spreadsheet could run as a formula gets a leading apostrophe ("'=1+1"), so it is
 * shown, never evaluated. Numbers (negative ones too), dates and blanks are written as they are.
 */
export function escapeCell<T>(value: T): T | string {
  return typeof value === 'string' && FORMULA_START.test(value) ? `'${value}` : value;
}
