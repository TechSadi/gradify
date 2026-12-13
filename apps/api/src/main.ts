import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Logger as NestLogger } from 'nestjs-pino';
import type { Logger } from 'pino';
import { AppModule } from './app.module';
import { configureApp } from './app.setup';
import { type Env, EnvError, loadEnv } from './config/env';
import { createLogger } from './lib/logger';
import { flushSentry, initSentry } from './lib/sentry';

// Render waits 30 s before it kills the process.
const SHUTDOWN_TIMEOUT_MS = 10_000;

async function bootstrap(env: Env, logger: Logger): Promise<void> {
  const app = await NestFactory.create<NestExpressApplication>(AppModule.register(env, logger), {
    abortOnError: false,
    bodyParser: false,
    bufferLogs: true,
  });
  app.useLogger(app.get(NestLogger));
  configureApp(app, env, logger);

  app.enableShutdownHooks();
  for (const signal of ['SIGTERM', 'SIGINT'] as const) {
    process.once(signal, () => {
      logger.info({ signal }, 'Shutting down');
      setTimeout(() => {
        logger.fatal('Shutdown took too long');
        process.exit(1);
      }, SHUTDOWN_TIMEOUT_MS).unref();
    });
  }

  await app.listen(env.PORT);
  logger.info({ port: env.PORT }, 'API ready');
}

function readEnv(): Env {
  try {
    return loadEnv();
  } catch (error) {
    if (!(error instanceof EnvError)) throw error;
    // The logger needs a valid environment, so this one message is plain text.
    console.error(error.message);
    process.exit(1);
  }
}

const env = readEnv();
const logger = createLogger(env);
// Before Nest starts, so that errors during start-up are reported too.
initSentry(env);

// Sentry's own handlers report both of these; ours log them and decide whether to exit.
process.on('unhandledRejection', (reason) => {
  logger.error({ err: reason }, 'Unhandled rejection');
});
process.on('uncaughtException', (error) => {
  logger.fatal({ err: error }, 'Uncaught exception');
  void flushSentry().finally(() => process.exit(1));
});

bootstrap(env, logger).catch((error: unknown) => {
  logger.fatal({ err: error }, 'The API could not start');
  void flushSentry().finally(() => process.exit(1));
});
