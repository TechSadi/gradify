import type { Env } from '../../src/config/env';

const LOCAL_HOSTS = ['localhost', '127.0.0.1', '[::1]'];

/** Seeding and resetting delete data, so they only ever run against this machine. */
export function assertLocalDatabase(
  env: Pick<Env, 'NODE_ENV' | 'DATABASE_URL' | 'DIRECT_DATABASE_URL'>,
): void {
  const local = [env.DATABASE_URL, env.DIRECT_DATABASE_URL].every((value) => {
    const url = new URL(value);
    // pg lets `?host=` replace the host in the URL.
    return LOCAL_HOSTS.includes(url.hostname) && !url.searchParams.has('host');
  });
  if (env.NODE_ENV === 'production' || !local) {
    throw new Error(
      'This only runs against a local database. Check NODE_ENV, DATABASE_URL and DIRECT_DATABASE_URL.',
    );
  }
}
