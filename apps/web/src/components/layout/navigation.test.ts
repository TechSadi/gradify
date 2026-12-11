import { describe, expect, it } from 'vitest';
import { activeItem } from './navigation';

describe('activeItem', () => {
  // The "Sidebar item" column of DESIGN-NOTES.md section 2.2.
  it.each([
    ['/dashboard', 'Overview'],
    ['/exams', 'Exams'],
    ['/exams/new', 'Exams'],
    ['/exams/e1/edit', 'Exams'],
    ['/exams/e1/import', 'Exams'],
    ['/exams/e1/import/j1', 'Exams'],
    ['/exams/e1/publish', 'Exams'],
    ['/exams/e1/preview', 'Exams'],
    ['/sessions', 'Sessions'],
    ['/sessions/s1/live', 'Sessions'],
    ['/sessions/s1/results', 'Analytics'],
    ['/sessions/s1/submissions', 'Analytics'],
    ['/analytics', 'Analytics'],
    ['/settings', 'Settings'],
  ])('%s belongs to %s', (pathname, label) => {
    expect(activeItem(pathname)?.label).toBe(label);
  });

  it.each(['/', '/examsheet', '/exam/482913'])('%s belongs to none', (pathname) => {
    expect(activeItem(pathname)).toBeUndefined();
  });
});
