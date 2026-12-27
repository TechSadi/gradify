import { type DynamicModule, Global, Module, type OnApplicationShutdown } from '@nestjs/common';
import { APP_FILTER } from '@nestjs/core';
import { LoggerModule } from 'nestjs-pino';
import type { Logger } from 'pino';
import { AllExceptionsFilter } from './common/filters/allExceptions.filter';
import { ENV, type Env } from './config/env';
import { RedisModule } from './lib/redis';
import { flushSentry } from './lib/sentry';
import { AuthModule } from './modules/auth/auth.module';
import { DashboardModule } from './modules/dashboard/dashboard.module';
import { ExamsModule } from './modules/exams/exams.module';
import { ExportsModule } from './modules/exports/exports.module';
import { HealthModule } from './modules/health/health.module';
import { ImportsModule } from './modules/imports/imports.module';
import { MaintenanceModule } from './modules/maintenance/maintenance.module';
import { QuestionsModule } from './modules/questions/questions.module';
import { ResultsModule } from './modules/results/results.module';
import { SessionsModule } from './modules/sessions/sessions.module';
import { StudentModule } from './modules/student/student.module';
import { UsersModule } from './modules/users/users.module';
import { PrismaModule } from './prisma/prisma.module';
import { PresenceModule } from './realtime/presence.module';
import { RealtimeModule } from './realtime/realtime.module';
import { RosterModule } from './realtime/roster.module';
import { SocketHubModule } from './realtime/socketHub';

// Global so that every feature module can inject ENV.
@Global()
@Module({})
export class AppModule implements OnApplicationShutdown {
  /** Graceful shutdown sends any queued error reports (up to 2 s) before the process exits. */
  onApplicationShutdown(): Promise<void> {
    return flushSentry();
  }

  static register(env: Env, logger: Logger): DynamicModule {
    return {
      module: AppModule,
      imports: [
        // configureApp mounts the request logger, ahead of every other middleware.
        LoggerModule.forRoot({ pinoHttp: { logger }, useExisting: true }),
        PrismaModule,
        RedisModule,
        SocketHubModule,
        PresenceModule,
        RosterModule,
        HealthModule,
        AuthModule,
        UsersModule,
        ExamsModule,
        QuestionsModule,
        SessionsModule,
        ResultsModule,
        ExportsModule,
        StudentModule,
        DashboardModule,
        ImportsModule,
        MaintenanceModule,
        RealtimeModule,
      ],
      providers: [
        { provide: ENV, useValue: env },
        { provide: APP_FILTER, useClass: AllExceptionsFilter },
      ],
      exports: [ENV],
    };
  }
}
