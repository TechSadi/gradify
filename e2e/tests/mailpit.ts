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
  expect(res.ok(), `Mailpit answers ${res.status()} (is \`pnpm db:up\` running?)`).toBe(true);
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

interface MailpitMessage {
  ID: string;
  Text: string;
}

/**
 * Waits for password reset email number `count` to this address and returns the link in it:
 * `APP_URL/reset-password#token=…`.
 */
export async function resetLink(
  request: APIRequestContext,
  to: string,
  count = 1,
): Promise<string> {
  const query = encodeURIComponent(`to:"${to}" subject:"Reset your"`);
  let ids: string[] = [];
  await expect
    .poll(
      async () => {
        const res = await request.get(`${MAILPIT_URL}/api/v1/search?query=${query}`);
        expect(res.ok(), `Mailpit answers ${res.status()} (is \`pnpm db:up\` running?)`).toBe(true);
        const { messages } = (await res.json()) as { messages: { ID: string }[] };
        ids = messages.map((message) => message.ID);
        return ids.length;
      },
      { message: `reset email ${count} to ${to}`, timeout: 15_000 },
    )
    .toBeGreaterThanOrEqual(count);
  const res = await request.get(`${MAILPIT_URL}/api/v1/message/${ids[0]}`);
  const { Text } = (await res.json()) as MailpitMessage;
  const link = /https?:\/\/\S+\/reset-password#token=[A-Za-z0-9_-]{43}/.exec(Text)?.[0];
  if (!link) throw new Error('No reset link in the email');
  return link;
}

export interface Email {
  id: string;
  subject: string;
}

/** Emails to this address whose subject contains `subject`, newest first. */
export async function emailsTo(
  request: APIRequestContext,
  to: string,
  subject: string,
): Promise<Email[]> {
  const query = encodeURIComponent(`to:"${to}" subject:"${subject}"`);
  const res = await request.get(`${MAILPIT_URL}/api/v1/search?query=${query}`);
  expect(res.ok(), `Mailpit answers ${res.status()} (is \`pnpm db:up\` running?)`).toBe(true);
  const { messages } = (await res.json()) as { messages: { ID: string; Subject: string }[] };
  return messages.map((message) => ({ id: message.ID, subject: message.Subject }));
}

/** The plain-text part of one email. */
export async function emailText(request: APIRequestContext, id: string): Promise<string> {
  const res = await request.get(`${MAILPIT_URL}/api/v1/message/${id}`);
  expect(res.ok(), `Mailpit answers ${res.status()}`).toBe(true);
  return ((await res.json()) as MailpitMessage).Text;
}
