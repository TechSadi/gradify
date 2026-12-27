import {
  type AuthResponse,
  type ChangePasswordInput,
  changePasswordSchema,
  FORGOT_PASSWORD_RATE_LIMIT,
  type ForgotPasswordInput,
  forgotPasswordSchema,
  REFRESH_COOKIE,
  type ResetPasswordInput,
  resetPasswordSchema,
  SIGN_IN_RATE_LIMIT,
  SIGN_UP_RATE_LIMIT,
  type SignInInput,
  signInSchema,
  type SignUpInput,
  signUpSchema,
  type VerifyEmailInput,
  type VerifyEmailResponse,
  verifyEmailSchema,
} from '@gradify/shared';
import {
  Body,
  Controller,
  Header,
  HttpCode,
  HttpStatus,
  Inject,
  Post,
  Req,
  Res,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import { AllowUnverified } from '../../common/decorators/allowUnverified.decorator';
import { type AuthenticatedUser, CurrentUser } from '../../common/decorators/currentUser.decorator';
import { Public } from '../../common/decorators/public.decorator';
import { RateLimit } from '../../common/decorators/rateLimit.decorator';
import { AppError } from '../../common/errors/appError';
import { ZodValidationPipe } from '../../common/pipes/zodValidation.pipe';
import { ENV, type Env } from '../../config/env';
import { type AuthSession, AuthService } from './auth.service';
import { clearAuthCookies, isSecureAppUrl, setAuthCookies } from './cookies';
import type { ClientInfo } from './refresh';
import { PasswordResetService } from './reset';

@Controller('auth')
export class AuthController {
  private readonly secureCookies: boolean;

  constructor(
    private readonly auth: AuthService,
    private readonly resets: PasswordResetService,
    @Inject(ENV) private readonly env: Pick<Env, 'REFRESH_TOKEN_TTL_DAYS' | 'APP_URL'>,
  ) {
    this.secureCookies = isSecureAppUrl(env.APP_URL);
  }

  @Public()
  @RateLimit('signup', SIGN_UP_RATE_LIMIT)
  @Post('signup')
  @HttpCode(HttpStatus.CREATED)
  @Header('Cache-Control', 'no-store')
  async signUp(
    @Body(new ZodValidationPipe(signUpSchema)) body: SignUpInput,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<AuthResponse> {
    return this.respond(res, await this.auth.signUp(body, clientOf(req)));
  }

  @Public()
  @RateLimit('signin', SIGN_IN_RATE_LIMIT)
  @Post('signin')
  @HttpCode(HttpStatus.OK)
  @Header('Cache-Control', 'no-store')
  async signIn(
    @Body(new ZodValidationPipe(signInSchema)) body: SignInInput,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<AuthResponse> {
    return this.respond(res, await this.auth.signIn(body, clientOf(req)));
  }

  @Public()
  @Post('refresh')
  @HttpCode(HttpStatus.OK)
  @Header('Cache-Control', 'no-store')
  async refresh(
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<AuthResponse> {
    try {
      return this.respond(res, await this.auth.refresh(refreshCookie(req), clientOf(req)));
    } catch (error) {
      // Only a refused token signs the browser out. After a server error it can try again.
      if (error instanceof AppError && error.status === 401) {
        clearAuthCookies(res, this.secureCookies);
      }
      throw error;
    }
  }

  @Public()
  @Post('signout')
  @HttpCode(HttpStatus.NO_CONTENT)
  async signOut(@Req() req: Request, @Res({ passthrough: true }) res: Response): Promise<void> {
    await this.auth.signOut(refreshCookie(req));
    clearAuthCookies(res, this.secureCookies);
  }

  @AllowUnverified()
  @Post('signout-all')
  @HttpCode(HttpStatus.NO_CONTENT)
  async signOutAll(
    @CurrentUser() user: AuthenticatedUser,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<void> {
    await this.auth.signOutAll(user.id, clientOf(req));
    clearAuthCookies(res, this.secureCookies);
  }

  @AllowUnverified()
  @Post('verify-email')
  @HttpCode(HttpStatus.OK)
  @Header('Cache-Control', 'no-store')
  async verifyEmail(
    @CurrentUser() user: AuthenticatedUser,
    @Body(new ZodValidationPipe(verifyEmailSchema)) body: VerifyEmailInput,
  ): Promise<VerifyEmailResponse> {
    return { user: await this.auth.verifyEmail(user.id, body.code) };
  }

  @AllowUnverified()
  @Post('verify-email/resend')
  @HttpCode(HttpStatus.NO_CONTENT)
  @Header('Cache-Control', 'no-store')
  async resendVerification(@CurrentUser() user: AuthenticatedUser): Promise<void> {
    await this.auth.resendVerification(user.id);
  }

  /** Always 204: the answer never says whether the email has an account. */
  @Public()
  @RateLimit('forgot', FORGOT_PASSWORD_RATE_LIMIT)
  @Post('password/forgot')
  @HttpCode(HttpStatus.NO_CONTENT)
  @Header('Cache-Control', 'no-store')
  async forgotPassword(
    @Body(new ZodValidationPipe(forgotPasswordSchema)) body: ForgotPasswordInput,
  ): Promise<void> {
    await this.resets.request(body.email);
  }

  /** Every session ends, this browser's too: the teacher signs in with the new password. */
  @Public()
  @Post('password/reset')
  @HttpCode(HttpStatus.NO_CONTENT)
  @Header('Cache-Control', 'no-store')
  async resetPassword(
    @Body(new ZodValidationPipe(resetPasswordSchema)) body: ResetPasswordInput,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<void> {
    await this.resets.reset(body.token, body.password, clientOf(req));
    clearAuthCookies(res, this.secureCookies);
  }

  /** Other devices are signed out; this one gets a new session. */
  @Post('password/change')
  @HttpCode(HttpStatus.OK)
  @Header('Cache-Control', 'no-store')
  async changePassword(
    @CurrentUser() user: AuthenticatedUser,
    @Body(new ZodValidationPipe(changePasswordSchema)) body: ChangePasswordInput,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<AuthResponse> {
    return this.respond(
      res,
      await this.auth.changePassword(user.id, body, refreshCookie(req), clientOf(req)),
    );
  }

  private respond(res: Response, session: AuthSession): AuthResponse {
    setAuthCookies(res, session.refreshToken, {
      ttlDays: this.env.REFRESH_TOKEN_TTL_DAYS,
      secure: this.secureCookies,
    });
    return { accessToken: session.accessToken, user: session.user };
  }
}

function refreshCookie(req: Request): string | undefined {
  const value: unknown = req.cookies?.[REFRESH_COOKIE];
  return typeof value === 'string' ? value : undefined;
}

function clientOf(req: Request): ClientInfo {
  return { ip: req.ip, userAgent: req.get('user-agent') };
}
