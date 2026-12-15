import { Controller, Get, Header, HttpStatus, Res } from '@nestjs/common';
import type { Response } from 'express';
import { AllowDirect } from '../../common/decorators/allowDirect.decorator';
import { Public } from '../../common/decorators/public.decorator';
import { SkipGlobalRateLimit } from '../../common/decorators/rateLimit.decorator';
import { HealthService, type HealthStatus } from './health.service';

// Uptime checks every few minutes; they never reach the database or Redis.
@Public()
@AllowDirect()
@SkipGlobalRateLimit()
@Controller('health')
export class HealthController {
  constructor(private readonly health: HealthService) {}

  @Get()
  @Header('Cache-Control', 'no-store')
  status(@Res({ passthrough: true }) res: Response): HealthStatus {
    return respond(res, this.health.status());
  }

  @Get('ready')
  @Header('Cache-Control', 'no-store')
  async ready(@Res({ passthrough: true }) res: Response): Promise<HealthStatus> {
    return respond(res, await this.health.readiness());
  }
}

function respond(res: Response, status: HealthStatus): HealthStatus {
  res.status(status.ok ? HttpStatus.OK : HttpStatus.SERVICE_UNAVAILABLE);
  return status;
}
