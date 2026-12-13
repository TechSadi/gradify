import { type APIRequestContext, expect } from '@playwright/test';

/** Mailpit in Docker catches every email the local API sends (docker-compose.yml). */
const MAILPIT_URL = 'http://localhost:8025';

interface MailpitSearch {
  messages: { Subject: string }[];
}

/** Verification emails to this address, newest first. */
async function verificationSubjects(request: APIRequestContext, to: string): Promise<string[]> {
  const query = encodeURIComponent(`to:"${to}" subject:"verification code"`);
  const res = await request.get(`${MAILPIT_URL}/api/v1/search?query=${query}`);
  expect(res.ok(), 'Mailpit answers (is `pnpm db:up` running?)').toBe(true);
  const { messages } = (await res.json()) as MailpitSearch;
  return messages.map((message) => message.Subject);
}

export const countVerificationEmails = async (request: APIRequestContext, to: string) =>
  (await verificationSubjects(request, to)).length;

/**
 * Waits for verification email number `count` to this address and returns its code. The
 * subject starts with it: "482913 is your Gradify verification code".
 */
export async function verificationCode(
  request: APIRequestContext,
  to: string,
  count = 1,
): Promise<string> {
  let subjects: string[] = [];
  await expect
    .poll(async () => (subjects = await verificationSubjects(request, to)).length, {
      message: `verification email ${count} to ${to}`,
      timeout: 15_000,
    })
    .toBeGreaterThanOrEqual(count);
  const code = /^(\d{6}) /.exec(subjects[0] ?? '')?.[1];
  if (!code) throw new Error(`No code in "${subjects[0]}"`);
  return code;
}
