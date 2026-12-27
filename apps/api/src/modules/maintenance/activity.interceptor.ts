import {
  type CallHandler,
  type ExecutionContext,
  Injectable,
  type NestInterceptor,
} from '@nestjs/common';
import type { Response } from 'express';
import type { Observable } from 'rxjs';
import { HealthController } from '../health/health.controller';
import { MaintenanceService } from './maintenance.service';

/**
 * Tells MaintenanceService that someone used the app, after the response is sent. Uptime checks
 * don't count, and requests a guard refused never get here: guards run before interceptors.
 */
@Injectable()
export class ActivityInterceptor implements NestInterceptor {
  constructor(private readonly maintenance: MaintenanceService) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    if (context.getType() === 'http' && context.getClass() !== HealthController) {
      context
        .switchToHttp()
        .getResponse<Response>()
        .once('finish', () => this.maintenance.noteActivity());
    }
    return next.handle();
  }
}
