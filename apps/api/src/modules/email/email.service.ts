import { Inject, Injectable, Optional } from '@nestjs/common';
import { PinoLogger } from 'nestjs-pino';
import { ENV, type Env } from '../../config/env';
import {
  EMAIL_TRANSPORT,
  EmailSendError,
  type EmailTransport,
  type OutgoingEmail,
} from './email.transport';
import { renderImportFinished } from './templates/import-finished';
import { renderResetPassword } from './templates/reset-password';
import { renderResultsReady } from './templates/results-ready';
import { renderVerifyEmail } from './templates/verify-email';

/** Waits before each retry: 3 retries after the first try. */
export const EMAIL_RETRY_DELAYS_MS = Symbol('EMAIL_RETRY_DELAYS_MS');
const DEFAULT_RETRY_DELAYS_MS = [1_000, 2_000, 4_000];

/** Who an email is for, for logs. Never the address or the content (codes, links). */
interface EmailMeta {
  template: string;
  userId: string;
}

/**
 * Renders and sends emails. Callers send after their transaction commits and don't wait:
 * a send never throws, and a final failure is logged (ARCHITECTURE.md › Background work).
 */
@Injectable()
export class EmailService {
  constructor(
    @Inject(EMAIL_TRANSPORT) private readonly transport: EmailTransport,
    @Inject(ENV) private readonly env: Pick<Env, 'APP_NAME' | 'APP_URL' | 'EMAIL_FROM'>,
    private readonly logger: PinoLogger,
    @Optional()
    @Inject(EMAIL_RETRY_DELAYS_MS)
    private readonly retryDelaysMs: readonly number[] = DEFAULT_RETRY_DELAYS_MS,
  ) {
    this.logger.setContext(EmailService.name);
  }

  async sendVerificationCode(input: { to: string; userId: string; code: string }): Promise<void> {
    const meta = { template: 'verify-email', userId: input.userId };
    try {
      const rendered = renderVerifyEmail({ appName: this.env.APP_NAME, code: input.code });
      await this.deliver({ from: this.env.EMAIL_FROM, to: input.to, ...rendered }, meta);
    } catch (error) {
      this.logFailure(error, meta, 0);
    }
  }

  /** The token goes in the link's URL fragment, never in a query string. */
  async sendPasswordReset(input: { to: string; userId: string; token: string }): Promise<void> {
    const meta = { template: 'reset-password', userId: input.userId };
    try {
      const resetUrl = new URL(`/reset-password#token=${input.token}`, this.env.APP_URL).href;
      const rendered = renderResetPassword({ appName: this.env.APP_NAME, resetUrl });
      await this.deliver({ from: this.env.EMAIL_FROM, to: input.to, ...rendered }, meta);
    } catch (error) {
      this.logFailure(error, meta, 0);
    }
  }

  /** The link opens the import's review page; the caller checks `notifyImportFinished`. */
  async sendImportFinished(input: {
    to: string;
    userId: string;
    outcome: 'ready' | 'failed';
    questionCount: number;
    fileName: string;
    examTitle: string;
    examId: string;
    jobId: string;
  }): Promise<void> {
    const meta = { template: 'import-finished', userId: input.userId };
    try {
      const reviewUrl = new URL(
        `/exams/${encodeURIComponent(input.examId)}/import/${encodeURIComponent(input.jobId)}`,
        this.env.APP_URL,
      ).href;
      const rendered = renderImportFinished({
        appName: this.env.APP_NAME,
        outcome: input.outcome,
        questionCount: input.questionCount,
        fileName: input.fileName,
        examTitle: input.examTitle,
        reviewUrl,
      });
      await this.deliver({ from: this.env.EMAIL_FROM, to: input.to, ...rendered }, meta);
    } catch (error) {
      this.logFailure(error, meta, 0);
    }
  }

  /** The link opens the session's results; the caller checks `notifyResultsReady`. */
  async sendResultsReady(input: {
    to: string;
    userId: string;
    examTitle: string;
    sessionId: string;
  }): Promise<void> {
    const meta = { template: 'results-ready', userId: input.userId };
    try {
      const resultsUrl = new URL(
        `/sessions/${encodeURIComponent(input.sessionId)}/results`,
        this.env.APP_URL,
      ).href;
      const rendered = renderResultsReady({
        appName: this.env.APP_NAME,
        examTitle: input.examTitle,
        resultsUrl,
      });
      await this.deliver({ from: this.env.EMAIL_FROM, to: input.to, ...rendered }, meta);
    } catch (error) {
      this.logFailure(error, meta, 0);
    }
  }

  private async deliver(email: OutgoingEmail, meta: EmailMeta): Promise<void> {
    for (let attempt = 0; ; attempt++) {
      try {
        await this.transport.send(email);
        return;
      } catch (error) {
        const retryable = !(error instanceof EmailSendError) || error.retryable;
        const delay = this.retryDelaysMs[attempt];
        if (!retryable || delay === undefined) {
          this.logFailure(error, meta, attempt + 1);
          return;
        }
        this.logger.warn({ ...meta, attempt: attempt + 1 }, 'Email send failed; retrying');
        await new Promise((resolve) => setTimeout(resolve, delay));
      }
    }
  }

  private logFailure(error: unknown, meta: EmailMeta, attempts: number): void {
    // Only our own messages: an SMTP or HTTP error can quote the recipient back.
    const errorCode = error instanceof Error ? error.name : 'Unknown';
    const reason = error instanceof EmailSendError ? error.message : undefined;
    this.logger.error({ ...meta, attempts, errorCode, reason }, 'Email not sent');
  }
}
