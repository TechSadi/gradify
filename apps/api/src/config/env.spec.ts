import { EnvError, loadMigrationUrl, parseEnv } from './env';

const DEVELOPMENT = {
  NODE_ENV: 'development',
  PORT: '4000',
  APP_NAME: 'Test App',
  APP_URL: 'http://localhost:3000',
  APP_ORIGIN: 'http://localhost:3000',
  TRUST_PROXY_HOPS: '1',
  DATABASE_URL: 'postgresql://gradify:gradify@localhost:5432/gradify',
  DIRECT_DATABASE_URL: 'postgresql://gradify:gradify@localhost:5432/gradify',
  JWT_SECRET: 'example-only-jwt-secret-do-not-use-in-production-example-only-jwt-secret',
  IP_HASH_SECRET: 'example-only-ip-hash-secret-do-not-use-in-production',
  EMAIL_TRANSPORT: 'smtp',
  SMTP_HOST: 'localhost',
  SMTP_PORT: '1025',
  EMAIL_FROM: 'no-reply@example.com',
};

const PRODUCTION = {
  ...DEVELOPMENT,
  NODE_ENV: 'production',
  APP_URL: 'https://app.test',
  APP_ORIGIN: 'https://app.test',
  TRUST_PROXY_HOPS: '2',
  DATABASE_URL: 'postgresql://app:s3cr3t@db.test/app?sslmode=require',
  DIRECT_DATABASE_URL: 'postgresql://app:s3cr3t@direct.db.test/app?sslmode=require',
  JWT_SECRET: 'j'.repeat(86),
  IP_HASH_SECRET: 'i'.repeat(43),
  PROXY_SECRET: 'p'.repeat(43),
  EMAIL_TRANSPORT: 'resend',
  RESEND_API_KEY: 're_key',
  EMAIL_FROM: 'no-reply@app.test',
  S3_ENDPOINT: 'https://s3.region.test',
  S3_REGION: 'region',
  S3_ACCESS_KEY_ID: 'key-id',
  S3_SECRET_ACCESS_KEY: 'key',
  S3_BUCKET_UPLOADS: 'uploads',
};

function failure(source: Record<string, string | undefined>): EnvError {
  try {
    parseEnv(source);
  } catch (error) {
    if (error instanceof EnvError) return error;
    throw error;
  }
  throw new Error('Expected parseEnv to fail');
}

describe('parseEnv', () => {
  it('accepts the local defaults and converts numbers', () => {
    const env = parseEnv(DEVELOPMENT);

    expect(env.PORT).toBe(4000);
    expect(env.TRUST_PROXY_HOPS).toBe(1);
    expect(env.SMTP_PORT).toBe(1025);
  });

  it('fills in the documented defaults', () => {
    const env = parseEnv({ ...DEVELOPMENT, PORT: undefined });

    expect(env).toMatchObject({
      PORT: 4000,
      ACCESS_TOKEN_TTL_SECONDS: 900,
      REFRESH_TOKEN_TTL_DAYS: 30,
      IMPORT_MAX_MEMORY_KB: 300_000,
      LOG_LEVEL: 'info',
      RENDER_GIT_COMMIT: 'dev',
    });
  });

  it('treats blank values as not set', () => {
    const env = parseEnv({ ...DEVELOPMENT, REDIS_URL: '', SENTRY_DSN: '  ' });

    expect(env.REDIS_URL).toBeUndefined();
    expect(env.SENTRY_DSN).toBeUndefined();
  });

  it('ignores variables it does not know', () => {
    expect(parseEnv({ ...DEVELOPMENT, NEXT_PUBLIC_APP_NAME: 'x' })).not.toHaveProperty(
      'NEXT_PUBLIC_APP_NAME',
    );
  });

  it('names every missing variable at once', () => {
    const { message } = failure({});

    for (const name of [
      'NODE_ENV',
      'APP_NAME',
      'APP_URL',
      'APP_ORIGIN',
      'TRUST_PROXY_HOPS',
      'DATABASE_URL',
      'DIRECT_DATABASE_URL',
      'JWT_SECRET',
      'IP_HASH_SECRET',
      'EMAIL_TRANSPORT',
      'EMAIL_FROM',
    ]) {
      expect(message).toContain(`${name}: is missing`);
    }
  });

  it('needs the proxy secret in production only', () => {
    expect(parseEnv(DEVELOPMENT).PROXY_SECRET).toBeUndefined();
    expect(failure({ ...PRODUCTION, PROXY_SECRET: undefined }).message).toContain(
      'PROXY_SECRET: is missing (required in production)',
    );
    expect(failure({ ...PRODUCTION, PROXY_SECRET: 'short' }).message).toContain(
      'PROXY_SECRET: must be at least 32 characters',
    );
  });

  it('reports missing and refused production values together', () => {
    const { message } = failure({
      ...PRODUCTION,
      APP_NAME: undefined,
      APP_URL: 'http://app.test',
    });

    expect(message).toContain('APP_NAME: is missing');
    expect(message).toContain('APP_URL: ');
  });

  it.each([
    ['PORT', '0'],
    ['PORT', 'abc'],
    ['TRUST_PROXY_HOPS', '-1'],
    ['TRUST_PROXY_HOPS', 'true'],
    ['APP_URL', 'javascript:alert(1)'],
    ['APP_ORIGIN', 'http://localhost:3000/path'],
    ['DATABASE_URL', 'mysql://localhost/app'],
    ['REDIS_URL', 'http://localhost'],
    ['JWT_SECRET', 'too-short'],
    ['IP_HASH_SECRET', 'too-short'],
    ['LOG_LEVEL', 'loud'],
    ['EMAIL_TRANSPORT', 'pigeon'],
  ])('rejects %s=%s', (name, value) => {
    expect(failure({ ...DEVELOPMENT, [name]: value }).message).toContain(`${name}: `);
  });

  it('never prints a value', () => {
    const { message } = failure({
      ...PRODUCTION,
      JWT_SECRET: 'hunter2',
      DATABASE_URL: 'mysql://user:hunter2@db',
      LOG_LEVEL: 'hunter2',
    });

    expect(message).not.toContain('hunter2');
  });

  it('needs SMTP settings only for the smtp transport', () => {
    expect(failure({ ...DEVELOPMENT, SMTP_HOST: '' }).message).toContain('SMTP_HOST: ');
    expect(failure({ ...DEVELOPMENT, EMAIL_TRANSPORT: 'resend' }).message).toContain(
      'RESEND_API_KEY: ',
    );
  });

  it('wants the Google and storage settings all together or not at all', () => {
    expect(failure({ ...DEVELOPMENT, GOOGLE_CLIENT_ID: 'id' }).message).toContain(
      'GOOGLE_CLIENT_SECRET: ',
    );
    expect(failure({ ...DEVELOPMENT, S3_REGION: 'region' }).message).toContain('S3_ENDPOINT: ');
  });

  describe('in production', () => {
    it('accepts real values', () => {
      expect(parseEnv(PRODUCTION).NODE_ENV).toBe('production');
    });

    it.each([
      ['JWT_SECRET', DEVELOPMENT.JWT_SECRET],
      ['IP_HASH_SECRET', DEVELOPMENT.IP_HASH_SECRET],
      ['DATABASE_URL', DEVELOPMENT.DATABASE_URL],
      ['DIRECT_DATABASE_URL', DEVELOPMENT.DIRECT_DATABASE_URL],
      ['APP_URL', 'http://app.test'],
      ['APP_ORIGIN', 'http://app.test'],
      ['S3_ENDPOINT', 'http://s3.test'],
      ['EMAIL_TRANSPORT', 'smtp'],
      ['EMAIL_FROM', DEVELOPMENT.EMAIL_FROM],
      ['S3_SECRET_ACCESS_KEY', ''],
      ['RESEND_API_KEY', ''],
      ['IP_HASH_SECRET', PRODUCTION.JWT_SECRET],
    ])('refuses %s=%s', (name, value) => {
      expect(failure({ ...PRODUCTION, [name]: value }).message).toContain(`${name}: `);
    });
  });
});

describe('loadMigrationUrl', () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  // Production never reads a .env file, so the one on this machine can't change the result.
  const setEnv = (env: Record<string, string>) =>
    jest.replaceProperty(process, 'env', { NODE_ENV: 'production', ...env });

  it('needs only DIRECT_DATABASE_URL', () => {
    setEnv({ DIRECT_DATABASE_URL: 'postgresql://db.test/app' });
    expect(loadMigrationUrl()).toBe('postgresql://db.test/app');
  });

  it('is undefined when it is not set, so that the client can still be generated', () => {
    setEnv({ DIRECT_DATABASE_URL: ' ' });
    expect(loadMigrationUrl()).toBeUndefined();
  });
});
