import {
  GOOGLE_LINK_PARAM,
  GOOGLE_OAUTH_COOKIE,
  GOOGLE_START_RATE_LIMIT,
  type GoogleLinkResponse,
  type GoogleLinkResult,
  googleCallbackQuerySchema,
  googleStartQuerySchema,
  REFRESH_COOKIE,
  type UserDTO,
} from '@gradify/shared';
import {
  Controller,
  Delete,
  Get,
  Header,
  HttpCode,
  HttpStatus,
  Inject,
  Post,
  Query,
  Req,
  Res,
  UseFilters,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import { PinoLogger } from 'nestjs-pino';
import {
  type AuthenticatedUser,
  CurrentUser,
} from '../../../common/decorators/currentUser.decorator';
import { Public } from '../../../common/decorators/public.decorator';
import { RateLimit } from '../../../common/decorators/rateLimit.decorator';
import { AppError } from '../../../common/errors/appError';
import { ENV, type Env } from '../../../config/env';
import { isSecureAppUrl, setAuthCookies } from '../cookies';
import { toUserDTO } from '../../users/users.serializer';
import { GoogleSignInError } from './google.client';
import { GOOGLE_ACCOUNT_TAKEN, GoogleAuthService, SETTINGS_PROFILE_PATH } from './google.service';
import { GOOGLE_FAILURE_PATH as FAILURE_PATH, GoogleStartFilter } from './googleStart.filter';
import { decodeOAuthState, oauthCookieOptions } from './oauthState';

const linkResultPath = (result: GoogleLinkResult) =>
  `${SETTINGS_PROFILE_PATH}&${GOOGLE_LINK_PARAM}=${result}`;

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
  @UseFilters(GoogleStartFilter)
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

    const state = decodeOAuthState(rawCookie);
    const linking = state?.linkUserId !== undefined;
    try {
      const query = googleCallbackQuerySchema.safeParse(rawQuery);
      if (!query.success) throw new GoogleSignInError('callback_query_invalid');
      const refresh: unknown = req.cookies?.[REFRESH_COOKIE];
      const outcome = await this.google.callback(
        query.data,
        state,
        { ip: req.ip, userAgent: req.get('user-agent') },
        typeof refresh === 'string' ? refresh : undefined,
      );
      if (outcome.kind === 'linked') return res.redirect(302, linkResultPath('linked'));
      setAuthCookies(res, outcome.session.refreshToken, {
        ttlDays: this.env.REFRESH_TOKEN_TTL_DAYS,
        secure: this.secureCookies,
      });
      res.redirect(302, outcome.next);
    } catch (error) {
      if (error instanceof GoogleSignInError) {
        // The reason only: never the code, the token or the email.
        this.logger.warn({ reason: error.reason, linking }, 'Google sign-in failed');
      } else {
        this.logger.error({ err: error, linking }, 'Google sign-in failed unexpectedly');
      }
      if (!linking) return res.redirect(302, FAILURE_PATH);
      const taken = error instanceof GoogleSignInError && error.reason === GOOGLE_ACCOUNT_TAKEN;
      res.redirect(302, linkResultPath(taken ? 'taken' : 'error'));
    }
  }
}

/** Settings: connect or disconnect Google for the signed-in, verified teacher. */
@Controller('auth/google/link')
export class GoogleLinkController {
  private readonly secureCookies: boolean;

  constructor(
    private readonly google: GoogleAuthService,
    @Inject(ENV) env: Pick<Env, 'APP_URL'>,
  ) {
    this.secureCookies = isSecureAppUrl(env.APP_URL);
  }

  /** Sets the `gr_oauth` cookie for a link and returns the Google address the page goes to. */
  @RateLimit('google-link', GOOGLE_START_RATE_LIMIT)
  @Post()
  @HttpCode(HttpStatus.OK)
  @Header('Cache-Control', 'no-store')
  async start(
    @CurrentUser() user: AuthenticatedUser,
    @Res({ passthrough: true }) res: Response,
  ): Promise<GoogleLinkResponse> {
    if (!this.google.configured) {
      throw new AppError('VALIDATION_ERROR', { message: 'Google sign-in isn’t available.' });
    }
    const { url, cookie } = await this.google.startLink(user.id);
    res.cookie(GOOGLE_OAUTH_COOKIE, cookie, oauthCookieOptions(this.secureCookies));
    return { url };
  }

  @Delete()
  @Header('Cache-Control', 'no-store')
  async unlink(@CurrentUser() user: AuthenticatedUser): Promise<UserDTO> {
    return toUserDTO(await this.google.unlink(user.id));
  }
}
