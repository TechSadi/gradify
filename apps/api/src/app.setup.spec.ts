import { Writable } from 'node:stream';
import {
  Body,
  Controller,
  ForbiddenException,
  Get,
  HttpException,
  Ip,
  Post,
  ServiceUnavailableException,
} from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { z } from 'zod';
import { AppModule } from './app.module';
import { configureApp } from './app.setup';
import { Public } from './common/decorators/public.decorator';
import { AppError } from './common/errors/appError';
import { ZodValidationPipe } from './common/pipes/zodValidation.pipe';
import { parseEnv } from './config/env';
import { createLogger } from './lib/logger';
import { HealthService } from './modules/health/health.service';
import { PrismaService } from './prisma/prisma.service';

const ORIGIN = 'http://localhost:3000';
const INTERNAL = { error: { code: 'INTERNAL_ERROR', message: 'Something went wrong.' } };

// These routes test the HTTP plumbing, not sign-in.
@Public()
@Controller('test')
class TestController {
  @Get('app-error')
  appError() {
    throw new AppError('EMAIL_TAKEN');
  }

  @Get('details')
  details() {
    throw new AppError('LIMIT_REACHED', { message: 'Too many exams.', details: { max: 5 } });
  }

  @Get('internal')
  internal() {
    throw new AppError('INTERNAL_ERROR', { message: 'hunter2', details: 'hunter2' });
  }

  @Get('forbidden')
  forbidden() {
    throw new ForbiddenException('hunter2');
  }

  @Get('teapot')
  teapot() {
    throw new HttpException('hunter2', 418);
  }

  @Get('unavailable')
  unavailable() {
    throw new ServiceUnavailableException('hunter2');
  }

  @Get('boom')
  boom() {
    throw Object.assign(new Error('hunter2 at 10.0.0.1'), { code: 'ECONNREFUSED' });
  }

  @Get('string')
  string() {
    throw 'hunter2';
  }

  @Get('ip')
  ip(@Ip() ip: string) {
    return { ip };
  }

  @Post('echo')
  echo(@Body(new ZodValidationPipe(z.strictObject({ text: z.string() }))) body: unknown) {
    return body;
  }
}

describe('HTTP setup', () => {
  let app: NestExpressApplication;
  let lines: string[];

  beforeEach(async () => {
    lines = [];
    const stream = new Writable({
      write(chunk, _encoding, done) {
        lines.push(String(chunk));
        done();
      },
    });
    const env = parseEnv({
      NODE_ENV: 'test',
      APP_NAME: 'Test App',
      APP_URL: ORIGIN,
      APP_ORIGIN: ORIGIN,
      TRUST_PROXY_HOPS: '1',
      DATABASE_URL: 'postgresql://localhost/test',
      DIRECT_DATABASE_URL: 'postgresql://localhost/test',
      JWT_SECRET: 'j'.repeat(64),
      IP_HASH_SECRET: 'i'.repeat(32),
      EMAIL_TRANSPORT: 'smtp',
      SMTP_HOST: 'localhost',
      EMAIL_FROM: 'no-reply@example.com',
      RENDER_GIT_COMMIT: 'abc123',
    });
    const logger = createLogger(env, stream);
    const module = await Test.createTestingModule({
      imports: [AppModule.register(env, logger)],
      controllers: [TestController],
    }).compile();
    app = module.createNestApplication<NestExpressApplication>({
      bodyParser: false,
      logger: false,
    });
    configureApp(app, env, logger);
    await app.init();
  });

  afterEach(() => app.close());

  const http = () => request(app.getHttpServer());
  const logs = () => lines.map((line) => JSON.parse(line) as Record<string, unknown>);

  describe('health', () => {
    it('answers from in-process state', async () => {
      const res = await http().get('/api/health').expect(200);

      expect(res.body).toEqual({
        ok: true,
        release: 'abc123',
        uptimeSec: expect.any(Number),
        db: 'unknown',
      });
      expect(res.headers['cache-control']).toBe('no-store');
    });

    it.each([
      { answers: true, status: 200, body: { ok: true, db: 'up' } },
      { answers: false, status: 503, body: { ok: false, db: 'down' } },
    ])(
      '/ready answers $status when the database is $body.db',
      async ({ answers, status, body }) => {
        jest.spyOn(app.get(PrismaService), 'ping').mockResolvedValue(answers);

        const res = await http().get('/api/health/ready').expect(status);

        expect(res.body).toMatchObject(body);
        expect(res.headers['cache-control']).toBe('no-store');
      },
    );

    it.each(['/api/health', '/api/health/ready'])('%s answers 503 in shutdown', async (path) => {
      app.get(HealthService).onModuleDestroy();

      const res = await http().get(path).expect(503);
      expect(res.body.ok).toBe(false);
    });

    it('lives under /api only and is not logged', async () => {
      await http().get('/health').expect(404);
      lines = [];
      await http().get('/api/health').expect(200);

      expect(lines).toEqual([]);
    });
  });

  describe('errors', () => {
    it('returns an AppError as code and message', async () => {
      const res = await http().get('/api/test/app-error').expect(409);

      expect(res.body).toEqual({
        error: {
          code: 'EMAIL_TAKEN',
          message: 'An account with this email already exists. Sign in instead.',
        },
      });
    });

    it('includes details when there are some', async () => {
      const res = await http().get('/api/test/details').expect(403);

      expect(res.body).toEqual({
        error: { code: 'LIMIT_REACHED', message: 'Too many exams.', details: { max: 5 } },
      });
    });

    it.each([
      ['internal', 500],
      ['unavailable', 503],
      ['boom', 500],
      ['string', 500],
    ])('hides what went wrong for %s', async (path, status) => {
      const res = await http().get(`/api/test/${path}`).expect(status);

      expect(res.body).toEqual(INTERNAL);
    });

    it('logs an unknown error with the request id and its system code', async () => {
      const res = await http().get('/api/test/boom');

      expect(logs()).toContainEqual(
        expect.objectContaining({
          level: 50,
          msg: 'Unhandled error',
          reqId: res.headers['x-request-id'],
          errorCode: 'ECONNREFUSED',
          err: expect.objectContaining({ stack: expect.stringContaining('hunter2') }),
        }),
      );
    });

    it.each([
      ['/api/test/forbidden', 403, 'FORBIDDEN'],
      ['/api/test/teapot', 418, 'VALIDATION_ERROR'],
      ['/api/nope', 404, 'NOT_FOUND'],
      ['/nope', 404, 'NOT_FOUND'],
      ['/api/%E0%A4%A', 400, 'VALIDATION_ERROR'],
    ])('never shows framework messages: %s', async (path, status, code) => {
      const res = await http().get(path).expect(status);

      expect(res.body.error.code).toBe(code);
      expect(JSON.stringify(res.body)).not.toMatch(/hunter2|Cannot GET|decode/);
    });
  });

  describe('request bodies', () => {
    it('parses JSON', async () => {
      await http().post('/api/test/echo').send({ text: 'hi' }).expect(201, { text: 'hi' });
    });

    it('rejects broken JSON without echoing it', async () => {
      const res = await http()
        .post('/api/test/echo')
        .type('json')
        .send('{"text": hunter2')
        .expect(400);

      expect(res.body).toEqual({
        error: { code: 'VALIDATION_ERROR', message: 'Check the details and try again.' },
      });
      expect(res.headers['x-request-id']).toBeDefined();
    });

    it('accepts 250 kB and rejects more than 256 kB', async () => {
      await http()
        .post('/api/test/echo')
        .send({ text: 'a'.repeat(250 * 1024) })
        .expect(201);
      const res = await http()
        .post('/api/test/echo')
        .send({ text: 'a'.repeat(257 * 1024) })
        .expect(413);

      expect(res.body.error.code).toBe('VALIDATION_ERROR');
    });

    it('only reads JSON', async () => {
      await http().post('/api/test/echo').type('form').send('text=hi').expect(400);
    });
  });

  describe('headers', () => {
    it('sets the security headers', async () => {
      const { headers } = await http().get('/api/health');

      expect(headers['strict-transport-security']).toBe('max-age=63072000; includeSubDomains');
      expect(headers['x-content-type-options']).toBe('nosniff');
      expect(headers['content-security-policy']).toContain("default-src 'self'");
      expect(headers).not.toHaveProperty('x-powered-by');
    });

    it('lets only APP_ORIGIN read responses', async () => {
      const own = await http().get('/api/health').set('Origin', ORIGIN);
      const other = await http().get('/api/health').set('Origin', 'https://evil.test');

      expect(own.headers['access-control-allow-origin']).toBe(ORIGIN);
      expect(own.headers['access-control-allow-credentials']).toBe('true');
      expect(other.headers).not.toHaveProperty('access-control-allow-origin');
    });

    it('trusts only the configured number of proxies', async () => {
      const res = await http().get('/api/test/ip').set('X-Forwarded-For', '6.6.6.6, 1.2.3.4');

      expect(res.body.ip).toBe('1.2.3.4');
    });

    it('keeps a well-formed request id and replaces any other', async () => {
      const kept = await http().get('/api/health').set('X-Request-Id', 'abcd-1234');
      const replaced = await http().get('/api/health').set('X-Request-Id', 'bad id {}');

      expect(kept.headers['x-request-id']).toBe('abcd-1234');
      expect(replaced.headers['x-request-id']).toMatch(/^[0-9a-f-]{36}$/);
    });
  });

  describe('global rate limit', () => {
    it('allows 300 requests a minute per IP address, then answers 429', async () => {
      const from = (ip: string) => http().get('/api/test/ip').set('X-Forwarded-For', ip);
      for (let i = 0; i < 300; i++) await from('1.2.3.4').expect(200);

      const res = await from('1.2.3.4').expect(429);

      expect(res.body.error.code).toBe('RATE_LIMITED');
      expect(Number(res.headers['retry-after'])).toBeGreaterThan(0);
      await from('5.6.7.8').expect(200);
    });

    it('leaves health checks out', async () => {
      for (let i = 0; i < 305; i++) {
        await http().get('/api/health').set('X-Forwarded-For', '1.2.3.4').expect(200);
      }
    });
  });

  it('logs requests without headers, query strings or IP addresses', async () => {
    const res = await http()
      .get('/api/test/ip?token=hunter2')
      .set('Cookie', 'gr_refresh=hunter2')
      .set('Authorization', 'Bearer hunter2')
      .set('X-Forwarded-For', '1.2.3.4');

    expect(lines.join('')).not.toMatch(/hunter2|1\.2\.3\.4/);
    expect(logs()).toEqual([
      expect.objectContaining({
        reqId: res.headers['x-request-id'],
        req: { method: 'GET', path: '/api/test/ip' },
        res: { statusCode: 200 },
        responseTime: expect.any(Number),
      }),
    ]);
  });
});
