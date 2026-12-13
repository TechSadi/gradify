import {
  DELETE_ACCOUNT_RATE_LIMIT,
  type DeleteAccountInput,
  deleteAccountSchema,
  type UpdateUserInput,
  type UserDTO,
  updateUserSchema,
} from '@gradify/shared';
import {
  Body,
  Controller,
  Delete,
  Get,
  Header,
  HttpCode,
  HttpStatus,
  Inject,
  Patch,
  Res,
} from '@nestjs/common';
import type { Response } from 'express';
import { AllowUnverified } from '../../common/decorators/allowUnverified.decorator';
import { type AuthenticatedUser, CurrentUser } from '../../common/decorators/currentUser.decorator';
import { RateLimit } from '../../common/decorators/rateLimit.decorator';
import { AppError } from '../../common/errors/appError';
import { ZodValidationPipe } from '../../common/pipes/zodValidation.pipe';
import { ENV, type Env } from '../../config/env';
import { clearAuthCookies, isSecureAppUrl } from '../auth/cookies';
import { toUserDTO } from './users.serializer';
import { UsersService } from './users.service';

@Controller('users')
export class UsersController {
  private readonly secureCookies: boolean;

  constructor(
    private readonly users: UsersService,
    @Inject(ENV) env: Pick<Env, 'APP_URL'>,
  ) {
    this.secureCookies = isSecureAppUrl(env.APP_URL);
  }

  // Open before verification: the verify-email screen shows the address.
  @AllowUnverified()
  @Get('me')
  @Header('Cache-Control', 'no-store')
  async me(@CurrentUser() current: AuthenticatedUser): Promise<UserDTO> {
    const user = await this.users.findActive(current.id);
    if (!user) throw new AppError('UNAUTHENTICATED');
    return toUserDTO(user);
  }

  /** Settings: profile, appearance and notifications. */
  @Patch('me')
  @Header('Cache-Control', 'no-store')
  async update(
    @CurrentUser() current: AuthenticatedUser,
    @Body(new ZodValidationPipe(updateUserSchema)) body: UpdateUserInput,
  ): Promise<UserDTO> {
    return toUserDTO(await this.users.update(current.id, body));
  }

  /** Deletes the account. Every session ends with it; this browser's cookies go too. */
  @RateLimit('delete-account', DELETE_ACCOUNT_RATE_LIMIT)
  @Delete('me')
  @HttpCode(HttpStatus.NO_CONTENT)
  async delete(
    @CurrentUser() current: AuthenticatedUser,
    @Body(new ZodValidationPipe(deleteAccountSchema)) body: DeleteAccountInput,
    @Res({ passthrough: true }) res: Response,
  ): Promise<void> {
    await this.users.delete(current.id, body);
    clearAuthCookies(res, this.secureCookies);
  }
}
