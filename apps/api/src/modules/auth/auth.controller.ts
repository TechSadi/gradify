import {
  type AuthResponse,
  REFRESH_COOKIE,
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
import { ZodValidationPipe } from '../../common/pipes/zodValidation.pipe';
import { ENV, type Env } from '../../config/env';
import { type AuthSession, AuthService } from './auth.service';
import { clearAuthCookies, isSecureAppUrl, setAuthCookies } from './cookies';
import type { ClientInfo } from './refresh';

@Controller('auth')
export class AuthController {
  private readonly secureCookies: boolean;

  constructor(
    private readonly auth: AuthService,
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
      // A refresh that fails leaves the browser signed out.
      clearAuthCookies(res, this.secureCookies);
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
    @Res({ passthrough: true }) res: Response,
  ): Promise<void> {
    await this.auth.signOutAll(user.id);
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
