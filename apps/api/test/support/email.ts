import type { EmailTransport, OutgoingEmail } from '../../src/modules/email/email.transport';

const WAIT_MS = 3_000;
const POLL_MS = 20;

/** Keeps every email instead of sending it. The test app always uses one. */
export class MemoryTransport implements EmailTransport {
  readonly sent: OutgoingEmail[] = [];

  async send(email: OutgoingEmail): Promise<void> {
    this.sent.push(email);
  }

  to(address: string): OutgoingEmail[] {
    return this.sent.filter((email) => email.to === address);
  }

  /** Emails go out after the response, so wait for the `count`-th one to this address. */
  async waitFor(address: string, count = 1): Promise<OutgoingEmail> {
    const deadline = Date.now() + WAIT_MS;
    while (this.to(address).length < count) {
      if (Date.now() > deadline) {
        throw new Error(`Email ${count} to ${address} never arrived`);
      }
      await new Promise((resolve) => setTimeout(resolve, POLL_MS));
    }
    return this.to(address)[count - 1]!;
  }
}

/** The 6-digit code in a verification email. */
export function codeIn(email: OutgoingEmail): string {
  const match = /\b(\d{6})\b/.exec(email.text);
  if (!match?.[1]) throw new Error('No code in the email');
  return match[1];
}

/** The token in a password reset email's link (`/reset-password#token=…`). */
export function resetTokenIn(email: OutgoingEmail): string {
  const match = /\/reset-password#token=([A-Za-z0-9_-]{43})\b/.exec(email.text);
  if (!match?.[1]) throw new Error('No reset link in the email');
  return match[1];
}
