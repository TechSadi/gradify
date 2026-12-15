import type { UserDTO } from '@gradify/shared';
import type { ShellTeacher } from '@/components/layout/types';

const TITLES = new Set(['dr', 'prof', 'mr', 'mrs', 'ms', 'mx', 'pr']);

/** "Aminata Ndiaye" → "AN", "Dr. A. Ndiaye" → "AN": first and last word, titles skipped. */
export function initialsOf(name: string): string {
  const words = name
    .split(/\s+/)
    .map((word) => word.replace(/[^\p{L}\p{N}]/gu, ''))
    .filter((word) => word && !TITLES.has(word.toLowerCase()));
  const first = words[0]?.[0] ?? '';
  const last = words.length > 1 ? (words.at(-1)?.[0] ?? '') : '';
  return (first + last).toUpperCase() || '?';
}

export function toShellTeacher(user: UserDTO): ShellTeacher {
  return {
    name: user.name,
    ...(user.displayTitle ? { title: user.displayTitle } : {}),
    initials: initialsOf(user.name),
    email: user.email,
  };
}
