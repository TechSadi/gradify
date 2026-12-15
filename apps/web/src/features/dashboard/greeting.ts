const TITLES = new Set(['dr', 'prof', 'mr', 'mrs', 'ms', 'mx', 'pr']);

const isTitle = (word: string) => TITLES.has(word.replace(/\.$/, '').toLowerCase());

/**
 * How the dashboard addresses a teacher: "Dr. Aminata Ndiaye" → "Dr. Ndiaye" (a title and the
 * surname, as in the mockup), "Aminata Ndiaye" → "Aminata".
 */
export function greetingName(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean);
  const [first, ...rest] = words;
  if (!first) return '';
  if (isTitle(first) && rest.length > 0) return `${first} ${rest.at(-1)}`;
  return first;
}

/** "Good evening, Dr. Ndiaye", from the browser's clock. */
export function greetingFor(name: string, now: Date): string {
  const hour = now.getHours();
  const part =
    hour >= 5 && hour < 12 ? 'morning' : hour >= 12 && hour < 18 ? 'afternoon' : 'evening';
  const who = greetingName(name);
  return who ? `Good ${part}, ${who}` : `Good ${part}`;
}

const DATE = new Intl.DateTimeFormat('en-GB', { weekday: 'long', day: 'numeric', month: 'long' });

/** "Wednesday, 9 December". */
export function formatToday(now: Date): string {
  const parts = Object.fromEntries(DATE.formatToParts(now).map((part) => [part.type, part.value]));
  return `${parts['weekday']}, ${parts['day']} ${parts['month']}`;
}
