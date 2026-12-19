import type { DashboardStatsDTO } from '@gradify/shared';
import { Controller, Get, Header } from '@nestjs/common';
import { type AuthenticatedUser, CurrentUser } from '../../common/decorators/currentUser.decorator';
import { DashboardService } from './dashboard.service';

@Controller('dashboard')
export class DashboardController {
  constructor(private readonly dashboard: DashboardService) {}

  @Get('stats')
  @Header('Cache-Control', 'no-store')
  stats(@CurrentUser() user: AuthenticatedUser): Promise<DashboardStatsDTO> {
    return this.dashboard.stats(user.id);
  }
}
