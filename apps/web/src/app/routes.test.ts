import { globSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// Every route in DESIGN-NOTES.md section 2 has a page, in the right layout.

const notes = readFileSync('../../docs/design/DESIGN-NOTES.md', 'utf8');
const inventory = notes.slice(notes.indexOf('## 2. '), notes.indexOf('## 3. '));

/** The "Route" column, without queries, fragments and patterns such as `/join/*`. */
const documented = [...inventory.matchAll(/^\| (?:\d+|—) \|[^|]*\|([^|]*)/gm)]
  .flatMap(([, cell = '']) => [...cell.matchAll(/`(\/[^`?#]*)/g)].map(([, route = '']) => route))
  .filter((route) => !route.includes('*'));

// Not in that column: named in the notes' text and in FOLDER-STRUCTURE.md.
const routes = [...documented, '/exam/[code]/lobby', '/privacy', '/terms'];

const files = globSync('src/app/**/page.tsx').map((file) => file.replaceAll('\\', '/'));
const fileOf = new Map(
  files.map((file) => [
    file
      .replace('src/app', '')
      .replace('/page.tsx', '')
      .replaceAll(/\/\([^)]+\)/g, '') || '/',
    file,
  ]),
);

const FULL_WIDTH = [
  '/exams/[examId]/edit',
  '/exams/[examId]/preview',
  '/sessions/[sessionId]/live',
  '/sessions/[sessionId]/results',
];

describe('routes', () => {
  it('finds the routes in DESIGN-NOTES.md', () => {
    // 8 public, 14 teacher, 2 student and 1 dev route. Fewer means a row no longer parses.
    expect(documented).toHaveLength(25);
  });

  it.each(routes)('%s has a page', (route) => {
    expect([...fileOf.keys()]).toContain(route);
  });

  it('gives each page its own tab title, except the homepage', () => {
    const untitled = files.filter(
      (file) => !/export (const metadata|.*generateMetadata)/.test(readFileSync(file, 'utf8')),
    );
    expect(untitled).toEqual(['src/app/(public)/page.tsx']);
  });

  it('keeps the four full-width teacher screens, and only those, out of the app shell', () => {
    const inGroup = (group: string) =>
      [...fileOf].filter(([, file]) => file.includes(group)).map(([route]) => route);
    expect(inGroup('(teacher)/(focus)/').sort()).toEqual(FULL_WIDTH);
    expect(inGroup('(teacher)/(shell)/')).toContain('/dashboard');
    expect(inGroup('(teacher)/')).toHaveLength(
      inGroup('(teacher)/(focus)/').length + inGroup('(teacher)/(shell)/').length,
    );
  });
});
