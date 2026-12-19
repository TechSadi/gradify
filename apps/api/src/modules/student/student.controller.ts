import {
  type JoinRequest,
  type JoinResponse,
  joinSchema,
  type LookupInput,
  lookupSchema,
  PARTICIPANT_COOKIE_PREFIX,
  type StudentAttempt,
  type StudentSessionInfo,
  type StudentTokenResponse,
  type AttemptResult,
  type SubmitAttemptBody,
  submitAttemptBodySchema,
} from '@gradify/shared';
import {
  Body,
  Controller,
  Get,
  Header,
  HttpCode,
  Inject,
  Param,
  Post,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import type { CookieOptions, Request, Response } from 'express';
import {
  type AuthenticatedParticipant,
  CurrentParticipant,
} from '../../common/decorators/currentParticipant.decorator';
import { Public } from '../../common/decorators/public.decorator';
import { StudentGuard } from '../../common/guards/student.guard';
import { uuidParam } from '../../common/pipes/uuidParam.pipe';
import { ZodValidationPipe } from '../../common/pipes/zodValidation.pipe';
import { ENV, type Env } from '../../config/env';
import { AttemptsService } from '../attempts/attempts.service';
import { isSecureAppUrl } from '../auth/cookies';
import { JoinGuard } from './join.guard';
import { StudentService } from './student.service';

const PARTICIPANT_COOKIE_PATH = '/api/student';

/** Students have no accounts: these routes need no teacher (docs/ARCHITECTURE.md, Student access). */
@Public()
@Controller('student')
export class StudentController {
  private readonly secureCookies: boolean;

  constructor(
    private readonly students: StudentService,
    private readonly attempts: AttemptsService,
    @Inject(ENV) env: Pick<Env, 'APP_URL'>,
  ) {
    this.secureCookies = isSecureAppUrl(env.APP_URL);
  }

  @Post('lookup')
  @HttpCode(200)
  @UseGuards(JoinGuard)
  @Header('Cache-Control', 'no-store')
  lookup(
    @Body(new ZodValidationPipe(lookupSchema)) body: LookupInput,
    @Req() req: Request,
  ): Promise<StudentSessionInfo> {
    return this.students.lookup(body.code, {
      participantToken: (sessionId) => participantCookie(req, sessionId),
    });
  }

  @Post('join')
  @UseGuards(JoinGuard)
  @Header('Cache-Control', 'no-store')
  async join(
    @Body(new ZodValidationPipe(joinSchema)) body: JoinRequest,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<JoinResponse> {
    const result = await this.students.join(body, {
      ip: req.ip,
      userAgent: req.get('user-agent'),
      participantToken: (sessionId) => participantCookie(req, sessionId),
    });
    res.cookie(cookieName(result.response.session.sessionId), result.participantToken, {
      ...this.cookieOptions(),
      maxAge: result.cookieMaxAgeMs,
    });
    return result.response;
  }

  @Post('sessions/:id/token')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  token(@Param('id', uuidParam) id: string, @Req() req: Request): Promise<StudentTokenResponse> {
    return this.students.refreshToken(id, participantCookie(req, id));
  }

  /**
   * Scheduled exams: the student pressed Start. 201 with a new attempt; 200 with the one that
   * exists when they had already started (a refresh or a second tab).
   */
  @Post('attempt/start')
  @UseGuards(StudentGuard)
  @Header('Cache-Control', 'no-store')
  async startAttempt(
    @CurrentParticipant() participant: AuthenticatedParticipant,
    @Res({ passthrough: true }) res: Response,
  ): Promise<StudentAttempt> {
    const { created, attempt } = await this.attempts.start(participant);
    res.status(created ? 201 : 200);
    return attempt;
  }

  /** The student's own attempt: questions in their order, without answers keys. */
  @Get('attempt')
  @UseGuards(StudentGuard)
  @Header('Cache-Control', 'no-store')
  readAttempt(
    @CurrentParticipant() participant: AuthenticatedParticipant,
  ): Promise<StudentAttempt> {
    return this.attempts.read(participant);
  }

  /**
   * Submits the student's attempt; idempotent by attempt (a repeat returns the stored result).
   * 10 per minute per participant, counted after the guard.
   */
  @Post('attempt/submit')
  @HttpCode(200)
  @UseGuards(StudentGuard)
  @Header('Cache-Control', 'no-store')
  submitAttempt(
    @CurrentParticipant() participant: AuthenticatedParticipant,
    @Body(new ZodValidationPipe(submitAttemptBodySchema)) body: SubmitAttemptBody,
  ): Promise<AttemptResult> {
    return this.attempts.submit(participant, body.submitKey);
  }

  /** The score once submitted, for the done page after a reload or in another tab. */
  @Get('attempt/result')
  @UseGuards(StudentGuard)
  @Header('Cache-Control', 'no-store')
  attemptResult(
    @CurrentParticipant() participant: AuthenticatedParticipant,
  ): Promise<AttemptResult> {
    return this.attempts.result(participant);
  }

  private cookieOptions(): CookieOptions {
    return {
      httpOnly: true,
      secure: this.secureCookies,
      sameSite: 'lax',
      path: PARTICIPANT_COOKIE_PATH,
    };
  }
}

const cookieName = (sessionId: string) => `${PARTICIPANT_COOKIE_PREFIX}${sessionId}`;

function participantCookie(req: Request, sessionId: string): string | undefined {
  const value: unknown = req.cookies?.[cookieName(sessionId)];
  return typeof value === 'string' ? value : undefined;
}
