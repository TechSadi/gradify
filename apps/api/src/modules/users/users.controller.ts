import type { UserDTO } from '@gradify/shared';
import { Controller, Get, Header } from '@nestjs/common';
import { AllowUnverified } from '../../common/decorators/allowUnverified.decorator';
import { type AuthenticatedUser, CurrentUser } from '../../common/decorators/currentUser.decorator';
import { AppError } from '../../common/errors/appError';
import { toUserDTO } from './users.serializer';
import { UsersService } from './users.service';

@Controller('users')
export class UsersController {
  constructor(private readonly users: UsersService) {}

  // Open before verification: the verify-email screen shows the address.
  @AllowUnverified()
  @Get('me')
  @Header('Cache-Control', 'no-store')
  async me(@CurrentUser() current: AuthenticatedUser): Promise<UserDTO> {
    const user = await this.users.findActive(current.id);
    if (!user) throw new AppError('UNAUTHENTICATED');
    return toUserDTO(user);
  }
}
