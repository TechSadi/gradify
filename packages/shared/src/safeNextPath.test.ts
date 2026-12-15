import { describe, expect, it } from 'vitest';
import { DEFAULT_NEXT_PATH, safeNextPath } from './safeNextPath';

describe('safeNextPath', () => {
  it.each(['/dashboard', '/exams/abc/edit', '/sessions?tab=past', '/settings#profile', '/'])(
    'keeps the relative path %s',
    (path) => expect(safeNextPath(path)).toBe(path),
  );

  it.each([
    ['nothing', undefined],
    ['null', null],
    ['an empty string', ''],
    ['a path without a leading slash', 'dashboard'],
    ['a protocol-relative URL', '//evil.example'],
    ['a backslash trick', '/\\evil.example'],
    ['a leading backslash', '\\evil.example'],
    ['an absolute URL', 'https://evil.example/dashboard'],
    ['a javascript: URL', 'javascript:alert(1)'],
    ['a tab inside', '/\t/evil.example'],
    ['a newline inside', '/dash\nboard'],
    ['a NUL inside', '/dash\u0000board'],
    ['a DEL inside', '/dash\u007fboard'],
    ['a very long value', `/${'a'.repeat(2048)}`],
  ])('falls back to the dashboard for %s', (_label, value) => {
    expect(safeNextPath(value)).toBe(DEFAULT_NEXT_PATH);
  });

  it('keeps an encoded slash, which the browser reads as part of a path on this site', () => {
    expect(safeNextPath('/%2F%2Fevil.example')).toBe('/%2F%2Fevil.example');
  });

  it('keeps a value of exactly the maximum length', () => {
    const longest = `/${'a'.repeat(2047)}`;
    expect(safeNextPath(longest)).toBe(longest);
  });

  it('accepts a custom fallback', () => {
    expect(safeNextPath('//evil.example', '/signin')).toBe('/signin');
  });
});
