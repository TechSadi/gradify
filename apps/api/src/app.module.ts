import { type DynamicModule, Global, Module } from '@nestjs/common';
import { APP_FILTER } from '@nestjs/core';
import { LoggerModule } from 'nestjs-pino';
import type { Logger } from 'pino';
import { AllExceptionsFilter } from './common/filters/allExceptions.filter';
import { ENV, type Env } from './config/env';
import { RedisModule } from './lib/redis';
import { AuthModule } from './modules/auth/auth.module';
import { HealthModule } from './modules/health/health.module';
import { UsersModule } from './modules/users/users.module';
import { PrismaModule } from './prisma/prisma.module';

// Global so that every feature module can inject ENV.
@Global()
@Module({})
export class AppModule {
  static register(env: Env, logger: Logger): DynamicModule {
    return {
      module: AppModule,
      imports: [
        // configureApp mounts the request logger, ahead of every other middleware.
        LoggerModule.forRoot({ pinoHttp: { logger }, useExisting: true }),
        PrismaModule,
        RedisModule,
        HealthModule,
        AuthModule,
        UsersModule,
      ],
      providers: [
        { provide: ENV, useValue: env },
        { provide: APP_FILTER, useClass: AllExceptionsFilter },
      ],
      exports: [ENV],
    };
  }
}
