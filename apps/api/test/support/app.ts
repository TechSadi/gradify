import { Writable } from 'node:stream';
import type { Type } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../../src/app.module';
import { configureApp } from '../../src/app.setup';
import { type Env, parseEnv } from '../../src/config/env';
import { createLogger } from '../../src/lib/logger';
import { EMAIL_TRANSPORT } from '../../src/modules/email/email.transport';
import { MAINTENANCE_OPTIONS } from '../../src/modules/maintenance/maintenance.service';
import type { TestDatabase } from './database';
import { MemoryTransport } from './email';

export const TEST_ORIGIN = 'http://localhost:3000';

export interface TestApp {
  app: NestExpressApplication;
  env: Env;
  /** Every email the app sent; nothing leaves the process. */
  emails: MemoryTransport;
  /**
   * A client with its own IP address, so per-IP limits don't leak between tests. It sends
   * Origin: TEST_ORIGIN like our web app does; override it to test the Origin check.
   */
  http(ip?: string): ReturnType<typeof request.agent>;
  /** Parsed log lines written so far. */
  logs(): Record<string, unknown>[];
  close(): Promise<void>;
}

let lastIp = 0;

/** A fresh documentation-range IP address (RFC 5737). */
export function nextIp(): string {
  lastIp++;
  return `198.51.${Math.floor(lastIp / 250) % 250}.${(lastIp % 250) + 1}`;
}

/** The whole API against the test database. No REDIS_URL, so limits are in memory. */
export async function createTestApp(
  db: TestDatabase,
  options: {
    controllers?: Type[];
    env?: Record<string, string>;
    /** Providers to replace, such as the calls to Google. */
    overrides?: { provide: unknown; useValue: unknown }[];
  } = {},
): Promise<TestApp> {
  const lines: string[] = [];
  const stream = new Writable({
    write(chunk, _encoding, done) {
      lines.push(String(chunk));
      done();
    },
  });
  const env = parseEnv({
    NODE_ENV: 'test',
    APP_NAME: 'Test App',
    APP_URL: TEST_ORIGIN,
    APP_ORIGIN: TEST_ORIGIN,
    TRUST_PROXY_HOPS: '1',
    DATABASE_URL: db.url,
    DIRECT_DATABASE_URL: db.url,
    JWT_SECRET: 'j'.repeat(64),
    IP_HASH_SECRET: 'i'.repeat(32),
    EMAIL_TRANSPORT: 'smtp',
    SMTP_HOST: 'localhost',
    EMAIL_FROM: 'no-reply@example.com',
    LOG_LEVEL: 'warn',
    ...options.env,
  });
  const logger = createLogger(env, stream);
  const emails = new MemoryTransport();
  let builder = Test.createTestingModule({
    imports: [AppModule.register(env, logger)],
    controllers: options.controllers ?? [],
  })
    .overrideProvider(EMAIL_TRANSPORT)
    .useValue(emails)
    // A cleanup in the background could race any test. The maintenance tests turn it on.
    .overrideProvider(MAINTENANCE_OPTIONS)
    .useValue({ enabled: false });
  for (const { provide, useValue } of options.overrides ?? []) {
    builder = builder.overrideProvider(provide).useValue(useValue);
  }
  const module = await builder.compile();
  const app = module.createNestApplication<NestExpressApplication>({
    bodyParser: false,
    logger: false,
  });
  configureApp(app, env, logger);
  await app.init();

  return {
    app,
    env,
    emails,
    http: (ip = nextIp()) =>
      request.agent(app.getHttpServer()).set('X-Forwarded-For', ip).set('Origin', TEST_ORIGIN),
    logs: () => lines.map((line) => JSON.parse(line) as Record<string, unknown>),
    close: () => app.close(),
  };
}

export interface ParsedCookie {
  value: string;
  attributes: Record<string, string | true>;
}

/** Set-Cookie headers by cookie name, with lower-cased attribute names. */
export function cookiesOf(res: { headers: Record<string, unknown> }): Record<string, ParsedCookie> {
  const header = res.headers['set-cookie'];
  const list = Array.isArray(header) ? (header as string[]) : header ? [String(header)] : [];
  const cookies: Record<string, ParsedCookie> = {};
  for (const line of list) {
    const [pair = '', ...parts] = line.split(';').map((part) => part.trim());
    const separator = pair.indexOf('=');
    const attributes: Record<string, string | true> = {};
    for (const part of parts) {
      const at = part.indexOf('=');
      if (at === -1) attributes[part.toLowerCase()] = true;
      else attributes[part.slice(0, at).toLowerCase()] = part.slice(at + 1);
    }
    cookies[pair.slice(0, separator)] = { value: pair.slice(separator + 1), attributes };
  }
  return cookies;
}

/** A cookie that a response deletes: empty and already expired. */
export function isCleared(cookie: ParsedCookie | undefined): boolean {
  const expires = cookie?.attributes['expires'];
  return (
    cookie?.value === '' && typeof expires === 'string' && new Date(expires).getTime() <= Date.now()
  );
}
