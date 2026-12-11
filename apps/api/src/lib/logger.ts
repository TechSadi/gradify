import { randomUUID } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import pino, { type DestinationStream, type Logger, type LoggerOptions } from 'pino';
import { type HttpLogger, pinoHttp } from 'pino-http';
import type { Env } from '../config/env';

const REDACTED_FIELDS = [
  'Authorization',
  'authorization',
  'Cookie',
  'cookie',
  'Set-Cookie',
  'set-cookie',
  'password',
  'currentPassword',
  'newPassword',
  'token',
  'accessToken',
  'refreshToken',
  'code',
  'response', // student answers
];
// Pino wildcards match one level each, so every depth needs its own path.
const REDACTED_PREFIXES = ['', '*', '*.*', '*.*.*'];

const HEALTH_PATH = /^\/api\/health(\/|$)/;
const REQUEST_ID = /^[A-Za-z0-9_-]{8,64}$/;

export function createLogger(
  env: Pick<Env, 'NODE_ENV' | 'LOG_LEVEL' | 'RENDER_GIT_COMMIT'>,
  destination?: DestinationStream,
): Logger {
  const options: LoggerOptions = {
    level: env.LOG_LEVEL,
    base: { service: 'api', env: env.NODE_ENV, release: env.RENDER_GIT_COMMIT },
    redact: {
      paths: REDACTED_PREFIXES.flatMap((prefix) =>
        REDACTED_FIELDS.map((field) => `${prefix}["${field}"]`),
      ),
      censor: '[redacted]',
    },
  };
  if (destination) return pino(options, destination);
  if (env.NODE_ENV === 'development') {
    options.transport = {
      // Pino can't find it by name from inside the webpack bundle.
      target: createRequire(resolve('package.json')).resolve('pino-pretty'),
      options: { ignore: 'pid,hostname,service,env,release', translateTime: 'SYS:HH:MM:ss' },
    };
  }
  return pino(options);
}

/** Logs one line per request and gives every request an id, returned as X-Request-Id. */
export function createHttpLogger(logger: Logger): HttpLogger {
  return pinoHttp({
    logger,
    quietReqLogger: true,
    customAttributeKeys: { reqId: 'reqId' },
    genReqId: (req: IncomingMessage, res: ServerResponse) => {
      const given = req.headers['x-request-id'];
      const id = typeof given === 'string' && REQUEST_ID.test(given) ? given : randomUUID();
      res.setHeader('X-Request-Id', id);
      return id;
    },
    // Health checks arrive every few seconds and say nothing.
    autoLogging: { ignore: (req) => HEALTH_PATH.test(pathOf(req.url)) },
    serializers: {
      // No headers, IP address or query string: they can hold credentials or personal data.
      req: (req: { method: string; url: string }) => ({
        method: req.method,
        path: pathOf(req.url),
      }),
      res: (res: { statusCode: number }) => ({ statusCode: res.statusCode }),
    },
  });
}

function pathOf(url = ''): string {
  return url.split('?', 1)[0] ?? '';
}
