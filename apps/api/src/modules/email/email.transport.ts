/** A rendered email, ready to send. `text` is the plain-text alternative and is never empty. */
export interface OutgoingEmail {
  from: string;
  to: string;
  subject: string;
  html: string;
  text: string;
}

/** SMTP to Mailpit in development, Resend's HTTPS API in production (EMAIL_TRANSPORT). */
export interface EmailTransport {
  send(email: OutgoingEmail): Promise<void>;
}

/** Injection token for the transport, so tests can keep emails in memory. */
export const EMAIL_TRANSPORT = Symbol('EMAIL_TRANSPORT');

/** A failed send. `retryable` is false when trying again can't help (a refused address or key). */
export class EmailSendError extends Error {
  readonly retryable: boolean;

  constructor(message: string, { retryable, cause }: { retryable: boolean; cause?: unknown }) {
    super(message, { cause });
    this.name = 'EmailSendError';
    this.retryable = retryable;
  }
}
