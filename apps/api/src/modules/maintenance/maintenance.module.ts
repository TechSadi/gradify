import { Module } from '@nestjs/common';
import { APP_INTERCEPTOR } from '@nestjs/core';
import { AuditModule } from '../audit/audit.module';
import { ActivityInterceptor } from './activity.interceptor';
import { MAINTENANCE_OPTIONS, MaintenanceService } from './maintenance.service';

@Module({
  imports: [AuditModule],
  providers: [
    MaintenanceService,
    { provide: MAINTENANCE_OPTIONS, useValue: {} },
    { provide: APP_INTERCEPTOR, useClass: ActivityInterceptor },
  ],
})
export class MaintenanceModule {}
