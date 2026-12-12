import { describe, expect, it } from 'vitest';
import { USER } from '@/test/fixtures';
import { initialsOf, toShellTeacher } from './teacherDisplay';

describe('initialsOf', () => {
  it.each([
    ['Aminata Ndiaye', 'AN'],
    ['Dr. A. Ndiaye', 'AN'],
    ['Cher', 'C'],
    ['  awa   diop  ', 'AD'],
    ['Jean-Paul Sartre Diallo', 'JD'],
    ['Prof Awa Ba', 'AB'],
    ['Élodie Ba', 'ÉB'],
    ['...', '?'],
  ])('%s → %s', (name, initials) => expect(initialsOf(name)).toBe(initials));
});

describe('toShellTeacher', () => {
  it('maps the API user to what the shell shows', () => {
    expect(toShellTeacher(USER)).toEqual({
      name: 'Aminata Ndiaye',
      title: 'Lecturer',
      initials: 'AN',
      email: 'a.teacher@example.com',
    });
    expect(toShellTeacher({ ...USER, displayTitle: null })).not.toHaveProperty('title');
  });
});
