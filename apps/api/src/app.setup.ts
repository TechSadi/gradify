import type { NestExpressApplication } from '@nestjs/platform-express';
import cookieParser from 'cookie-parser';
import helmet from 'helmet';
import type { Logger } from 'pino';
import type { Env } from './config/env';
import { createHttpLogger } from './lib/logger';

const BODY_LIMIT_BYTES = 256 * 1024;
const HSTS_MAX_AGE_SEC = 63_072_000;

/**
 * The order is part of the design, see ARCHITECTURE.md, Request flow: REST.
 * Create the app with `bodyParser: false`, or Nest adds its own parsers.
 */
export function configureApp(
  app: NestExpressApplication,
  env: Pick<Env, 'APP_ORIGIN' | 'TRUST_PROXY_HOPS'>,
  logger: Logger,
): void {
  app.set('trust proxy', env.TRUST_PROXY_HOPS);
  app.use(createHttpLogger(logger));
  app.use(
    helmet({ strictTransportSecurity: { maxAge: HSTS_MAX_AGE_SEC, includeSubDomains: true } }),
  );
  // A list, not a string: a string is sent to every origin that asks.
  app.enableCors({ origin: [env.APP_ORIGIN], credentials: true });
  app.use(cookieParser());
  app.useBodyParser('json', { limit: BODY_LIMIT_BYTES });
  app.setGlobalPrefix('api');
}
