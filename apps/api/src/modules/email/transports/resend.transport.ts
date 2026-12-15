import { EmailSendError, type EmailTransport, type OutgoingEmail } from '../email.transport';

const ENDPOINT = 'https://api.resend.com/emails';
const TIMEOUT_MS = 10_000;

/** Resend's HTTPS API, called with fetch (Render blocks outbound SMTP). */
export class ResendTransport implements EmailTransport {
  constructor(
    private readonly apiKey: string,
    private readonly fetchFn: typeof fetch = fetch,
  ) {}

  async send(email: OutgoingEmail): Promise<void> {
    let res: Response;
    try {
      res = await this.fetchFn(ENDPOINT, {
        method: 'POST',
        headers: { Authorization: `Bearer ${this.apiKey}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          from: email.from,
          to: [email.to],
          subject: email.subject,
          html: email.html,
          text: email.text,
        }),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
    } catch (error) {
      throw new EmailSendError('Resend could not be reached', { retryable: true, cause: error });
    }
    if (res.ok) return;
    // Only the status: the body may echo the message back.
    await res.body?.cancel();
    throw new EmailSendError(`Resend answered ${res.status}`, {
      retryable: res.status === 429 || res.status >= 500,
    });
  }
}
