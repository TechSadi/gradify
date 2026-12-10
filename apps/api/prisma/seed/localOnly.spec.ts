import { assertLocalDatabase } from './localOnly';

const LOCAL = 'postgresql://gradify:gradify@localhost:5432/gradify';
const REMOTE = 'postgresql://app:hunter2@db.example.com/app';
const env = {
  NODE_ENV: 'development' as const,
  DATABASE_URL: LOCAL,
  DIRECT_DATABASE_URL: LOCAL,
};

describe('assertLocalDatabase', () => {
  it.each(['localhost', '127.0.0.1', '[::1]'])('accepts %s', (host) => {
    const url = `postgresql://x:x@${host}:5432/x`;
    expect(() =>
      assertLocalDatabase({ ...env, DATABASE_URL: url, DIRECT_DATABASE_URL: url }),
    ).not.toThrow();
  });

  it.each([
    ['production', { NODE_ENV: 'production' as const }],
    ['a remote DATABASE_URL', { DATABASE_URL: REMOTE }],
    ['a remote DIRECT_DATABASE_URL', { DIRECT_DATABASE_URL: REMOTE }],
    ['a host parameter that overrides localhost', { DATABASE_URL: `${LOCAL}?host=db.example.com` }],
  ])('refuses %s', (_name, change) => {
    expect(() => assertLocalDatabase({ ...env, ...change })).toThrow('local database');
  });

  it('never shows the password', () => {
    expect(() => assertLocalDatabase({ ...env, DATABASE_URL: REMOTE })).toThrow(
      expect.objectContaining({ message: expect.not.stringContaining('hunter2') }),
    );
  });
});
