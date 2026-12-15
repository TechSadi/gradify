import type { UserDTO } from '@gradify/shared';

/** A signed-in teacher, as the API returns them. */
export const USER: UserDTO = {
  id: '0193b3c4-5d6e-7f80-8a9b-0c1d2e3f4a5b',
  email: 'a.teacher@example.com',
  emailVerified: true,
  name: 'Aminata Ndiaye',
  displayTitle: 'Lecturer',
  school: null,
  avatarUrl: null,
  plan: 'free',
  theme: 'system',
  notifyResultsReady: true,
  notifyImportFinished: true,
  notifyUsage80: true,
  hasPassword: true,
  passwordChangedAt: '2026-09-01T10:00:00.000Z',
  googleLinked: false,
  googleEmail: null,
};

export const jsonResponse = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

export const errorResponse = (status: number, code: string, message = 'msg', details?: unknown) =>
  jsonResponse(status, { error: { code, message, details } });
