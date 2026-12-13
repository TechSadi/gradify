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
    helmet({
      // The API answers JSON and redirects only: nothing may load, frame it or submit to it.
      contentSecurityPolicy: {
        useDefaults: false,
        directives: {
          defaultSrc: ["'none'"],
          baseUri: ["'none'"],
          formAction: ["'none'"],
          frameAncestors: ["'none'"],
        },
      },
      strictTransportSecurity: { maxAge: HSTS_MAX_AGE_SEC, includeSubDomains: true },
      xFrameOptions: { action: 'deny' },
    }),
  );
  // A list, not a string: a string is sent to every origin that asks.
  app.enableCors({ origin: [env.APP_ORIGIN], credentials: true });
  app.use(cookieParser());
  app.useBodyParser('json', { limit: BODY_LIMIT_BYTES });
  app.setGlobalPrefix('api');
}
