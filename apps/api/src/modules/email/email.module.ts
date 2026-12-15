import { Module } from '@nestjs/common';
import { ENV, type Env } from '../../config/env';
import { EmailService } from './email.service';
import { EMAIL_TRANSPORT, type EmailTransport } from './email.transport';
import { ResendTransport } from './transports/resend.transport';
import { SmtpTransport } from './transports/smtp.transport';

/** env.ts guarantees the settings of the chosen transport are set. */
function createTransport(env: Env): EmailTransport {
  if (env.EMAIL_TRANSPORT === 'resend') return new ResendTransport(env.RESEND_API_KEY ?? '');
  return new SmtpTransport(env.SMTP_HOST ?? 'localhost', env.SMTP_PORT);
}

@Module({
  providers: [
    EmailService,
    { provide: EMAIL_TRANSPORT, useFactory: createTransport, inject: [ENV] },
  ],
  exports: [EmailService],
})
export class EmailModule {}
