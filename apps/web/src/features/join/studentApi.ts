import {
  type JoinInput,
  type JoinResponse,
  joinResponseSchema,
  type LookupInput,
  type StudentSessionInfo,
  studentSessionInfoSchema,
  studentTokenResponseSchema,
} from '@gradify/shared';
import { api } from '@/lib/api';

// Students have no accounts (docs/ARCHITECTURE.md, Student access). The participant token is an
// httpOnly cookie the browser sends by itself; the short-lived student JWT is kept here, in
// memory and in sessionStorage so a reload in the same tab keeps it.

const TOKEN_KEY = (sessionId: string) => `gr_st_${sessionId}`;
/** The name the student joined with, for the lobby greeting. */
const NAME_KEY = (code: string) => `gr_sn_${code}`;

const tokens = new Map<string, string>();

function storage(): Storage | null {
  try {
    return typeof window === 'undefined' ? null : window.sessionStorage;
  } catch {
    // Storage can be blocked (private mode, cookie settings): memory still works.
    return null;
  }
}

function saveStudentToken(sessionId: string, accessToken: string) {
  tokens.set(sessionId, accessToken);
  try {
    storage()?.setItem(TOKEN_KEY(sessionId), accessToken);
  } catch {
    // Full or blocked storage: keep the token in memory only.
  }
}

/** The student JWT for a session, or null before joining. */
export function getStudentToken(sessionId: string): string | null {
  return tokens.get(sessionId) ?? storage()?.getItem(TOKEN_KEY(sessionId)) ?? null;
}

/** Forgets every student token, for tests. */
export function clearStudentTokens() {
  tokens.clear();
}

export function saveJoinedName(code: string, name: string) {
  try {
    storage()?.setItem(NAME_KEY(code), name);
  } catch {
    // Without storage the lobby greets without the name.
  }
}

export function getJoinedName(code: string): string | null {
  return storage()?.getItem(NAME_KEY(code)) ?? null;
}

/** The session joined with a code, so /exam/[code] knows it without asking again. */
const INFO_KEY = (code: string) => `gr_si_${code}`;

export function saveSessionInfo(code: string, info: StudentSessionInfo) {
  try {
    storage()?.setItem(INFO_KEY(code), JSON.stringify(info));
  } catch {
    // Without storage the exam page looks the code up again.
  }
}

/** The stored session, or null when missing or no longer in the current shape. */
export function readSessionInfo(code: string): StudentSessionInfo | null {
  try {
    const raw = storage()?.getItem(INFO_KEY(code));
    if (!raw) return null;
    const parsed = studentSessionInfoSchema.safeParse(JSON.parse(raw));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

/** "Exam found": what the name step shows before the student types a name. */
export const lookupSession = (body: LookupInput) =>
  api<StudentSessionInfo>('/api/student/lookup', {
    method: 'POST',
    body,
    auth: false,
    schema: studentSessionInfoSchema,
  });

/** Joins and keeps the student token. The participant cookie is set by the API. */
export async function joinSession(body: JoinInput): Promise<JoinResponse> {
  const joined = await api<JoinResponse>('/api/student/join', {
    method: 'POST',
    body,
    auth: false,
    schema: joinResponseSchema,
  });
  saveStudentToken(joined.session.sessionId, joined.accessToken);
  return joined;
}

/** A new student token from the participant cookie, after the old one expired. */
export async function refreshStudentToken(sessionId: string): Promise<string> {
  const { accessToken } = await api<{ accessToken: string }>(
    `/api/student/sessions/${encodeURIComponent(sessionId)}/token`,
    { method: 'POST', auth: false, schema: studentTokenResponseSchema },
  );
  saveStudentToken(sessionId, accessToken);
  return accessToken;
}
