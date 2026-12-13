import {
  GOOGLE_OAUTH_COOKIE,
  GOOGLE_SIGN_IN_ERROR,
  GOOGLE_START_RATE_LIMIT,
  googleCallbackQuerySchema,
  googleStartQuerySchema,
} from '@gradify/shared';
import { Controller, Get, Header, Inject, Query, Req, Res } from '@nestjs/common';
import type { Request, Response } from 'express';
import { PinoLogger } from 'nestjs-pino';
import { Public } from '../../../common/decorators/public.decorator';
import { RateLimit } from '../../../common/decorators/rateLimit.decorator';
import { ENV, type Env } from '../../../config/env';
import { isSecureAppUrl, setAuthCookies } from '../cookies';
import { GoogleSignInError } from './google.client';
import { GoogleAuthService } from './google.service';
import { oauthCookieOptions } from './oauthState';

const FAILURE_PATH = `/signin?error=${GOOGLE_SIGN_IN_ERROR}`;

/**
 * Browser navigations, not API calls: every answer is a redirect, never JSON. Queries are
 * checked with the shared zod schemas by hand, so a bad one redirects instead of answering 400.
 */
@Public()
@Controller('auth/google')
export class GoogleAuthController {
  private readonly secureCookies: boolean;

  constructor(
    private readonly google: GoogleAuthService,
    @Inject(ENV) private readonly env: Pick<Env, 'REFRESH_TOKEN_TTL_DAYS' | 'APP_URL'>,
    private readonly logger: PinoLogger,
  ) {
    this.secureCookies = isSecureAppUrl(env.APP_URL);
    this.logger.setContext(GoogleAuthController.name);
  }

  @RateLimit('google-start', GOOGLE_START_RATE_LIMIT)
  @Get('start')
  @Header('Cache-Control', 'no-store')
  start(@Query() rawQuery: unknown, @Res() res: Response): void {
    const query = googleStartQuerySchema.safeParse(rawQuery);
    if (!this.google.configured || !query.success) {
      this.logger.warn(
        { reason: query.success ? 'not_configured' : 'start_query_invalid' },
        'Google sign-in did not start',
      );
      return res.redirect(302, FAILURE_PATH);
    }
    const { url, cookie } = this.google.start(query.data.next, query.data.keep === '1');
    res.cookie(GOOGLE_OAUTH_COOKIE, cookie, oauthCookieOptions(this.secureCookies));
    res.redirect(302, url);
  }

  /** Limited by start: without the cookie that start sets, nothing here reaches Google. */
  @Get('callback')
  @Header('Cache-Control', 'no-store')
  async callback(@Query() rawQuery: unknown, @Req() req: Request, @Res() res: Response) {
    const rawCookie: unknown = req.cookies?.[GOOGLE_OAUTH_COOKIE];
    // One use only, whatever happens next.
    const { maxAge: _maxAge, ...clearOptions } = oauthCookieOptions(this.secureCookies);
    res.clearCookie(GOOGLE_OAUTH_COOKIE, clearOptions);

    try {
      const query = googleCallbackQuerySchema.safeParse(rawQuery);
      if (!query.success) throw new GoogleSignInError('callback_query_invalid');
      const { session, next } = await this.google.callback(query.data, rawCookie, {
        ip: req.ip,
        userAgent: req.get('user-agent'),
      });
      setAuthCookies(res, session.refreshToken, {
        ttlDays: this.env.REFRESH_TOKEN_TTL_DAYS,
        secure: this.secureCookies,
      });
      res.redirect(302, next);
    } catch (error) {
      if (error instanceof GoogleSignInError) {
        // The reason only: never the code, the token or the email.
        this.logger.warn({ reason: error.reason }, 'Google sign-in failed');
      } else {
        this.logger.error({ err: error }, 'Google sign-in failed unexpectedly');
      }
      res.redirect(302, FAILURE_PATH);
    }
  }
}
