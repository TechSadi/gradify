import { createTransport, type Transporter } from 'nodemailer';
import { EmailSendError, type EmailTransport, type OutgoingEmail } from '../email.transport';

const TIMEOUT_MS = 10_000;

/** Plain SMTP, for Mailpit in development. Production refuses EMAIL_TRANSPORT=smtp (env.ts). */
export class SmtpTransport implements EmailTransport {
  private readonly transporter: Transporter;

  constructor(host: string, port: number) {
    this.transporter = createTransport({
      host,
      port,
      secure: false,
      connectionTimeout: TIMEOUT_MS,
      greetingTimeout: TIMEOUT_MS,
      socketTimeout: TIMEOUT_MS,
    });
  }

  async send(email: OutgoingEmail): Promise<void> {
    try {
      await this.transporter.sendMail(email);
    } catch (error) {
      // SMTP 5xx replies are permanent; connection errors and 4xx replies may pass.
      const responseCode =
        error instanceof Error && 'responseCode' in error ? Number(error.responseCode) : 0;
      throw new EmailSendError('SMTP send failed', {
        retryable: !(responseCode >= 500),
        cause: error,
      });
    }
  }
}
