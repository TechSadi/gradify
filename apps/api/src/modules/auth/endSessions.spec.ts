import type { PinoLogger } from 'nestjs-pino';
import type { RateLimitStore } from '../../lib/redis';
import type { PrismaService } from '../../prisma/prisma.service';
import type { SocketHub } from '../../realtime/socketHub';
import type { AuditService } from '../audit/audit.service';
import type { EmailService } from '../email/email.service';
import type { UsersService } from '../users/users.service';
import { AuthService } from './auth.service';
import type { BreachedPasswords } from './breached';
import type { CredentialsService } from './credentials';
import type { GoogleClient } from './google/google.client';
import { GoogleAuthService } from './google/google.service';
import type { OAuthState } from './google/oauthState';
import type { LockoutService } from './lockout';
import type { PasswordService } from './password';
import type { RefreshTokenService } from './refresh';
import { PasswordResetService } from './reset';
import type { TokensService } from './tokens';
import type { EmailVerificationService } from './verify';

const USER_ID = 'teacher-1';
const CLIENT = {} as Parameters<AuthService['changePassword']>[3];
const AUDIT = { record: () => Promise.resolve() } as unknown as AuditService;

/** Whatever ends a teacher's sessions also closes their open sockets, once that is committed. */
describe('ending a teacher’s sessions closes their sockets', () => {
  /** What happened, in order. */
  let log: string[];
  let commitError: Error | null;
  /** The account Google sign-in finds by email. */
  let sameEmail: { id: string; deletedAt: null; emailVerifiedAt: Date | null; oauthAccounts: [] };
  let prisma: PrismaService;
  let hub: SocketHub;
  let refreshTokens: RefreshTokenService;
  let passwords: PasswordService;
  let breached: BreachedPasswords;
  let tokens: TokensService;
  let lockout: LockoutService;

  beforeEach(() => {
    log = [];
    commitError = null;
    sameEmail = { id: USER_ID, deletedAt: null, emailVerifiedAt: null, oauthAccounts: [] };
    const user = { id: USER_ID, email: 'a@example.edu', passwordHash: 'old', name: 'A' };
    const tx = {
      user: {
        update: jest.fn().mockResolvedValue({ email: user.email }),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
        findFirst: jest.fn().mockResolvedValue(user),
        findUnique: jest.fn(() => Promise.resolve(sameEmail)),
      },
      passwordReset: {
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
        deleteMany: jest.fn().mockResolvedValue({ count: 0 }),
      },
      oauthAccount: {
        findUnique: jest.fn().mockResolvedValue(null),
        create: jest.fn().mockResolvedValue({}),
      },
      emailCode: { deleteMany: jest.fn().mockResolvedValue({ count: 0 }) },
    };
    prisma = {
      user: { findFirst: jest.fn().mockResolvedValue(user) },
      passwordReset: {
        findUnique: jest.fn().mockResolvedValue({
          id: 'reset-1',
          userId: USER_ID,
          usedAt: null,
          expiresAt: new Date(Date.now() + 60_000),
        }),
      },
      transaction: async (run: (client: unknown) => Promise<unknown>) => {
        const result = await run(tx);
        if (commitError) throw commitError;
        log.push('commit');
        return result;
      },
    } as unknown as PrismaService;
    hub = {
      disconnectTeacher: (userId: string) => log.push(`disconnect ${userId}`),
    } as unknown as SocketHub;
    refreshTokens = {
      revokeAll: jest.fn().mockResolvedValue(undefined),
      isPersistent: jest.fn().mockResolvedValue(false),
      issue: jest.fn().mockResolvedValue({}),
    } as unknown as RefreshTokenService;
    passwords = { hash: jest.fn().mockResolvedValue('new') } as unknown as PasswordService;
    breached = { assertNotBreached: jest.fn() } as unknown as BreachedPasswords;
    tokens = { hashToken: () => 'hash', signAccess: () => 'jwt' } as unknown as TokensService;
    lockout = {
      clear: jest.fn().mockResolvedValue(undefined),
      unlock: jest.fn().mockResolvedValue(undefined),
    } as unknown as LockoutService;
  });

  const auth = () => {
    const service = new AuthService(
      prisma,
      {} as UsersService,
      passwords,
      breached,
      tokens,
      refreshTokens,
      lockout,
      {} as EmailVerificationService,
      { assertPassword: jest.fn().mockResolvedValue(undefined) } as unknown as CredentialsService,
      hub,
      AUDIT,
    );
    jest
      .spyOn(service, 'sessionFor')
      .mockResolvedValue({} as Awaited<ReturnType<AuthService['sessionFor']>>);
    return service;
  };

  const googleSignIn = () => {
    const google = {
      exchangeCode: jest.fn().mockResolvedValue('id-token'),
      verifyIdToken: jest.fn().mockResolvedValue({
        sub: 'sub-1',
        email: 'a@example.edu',
        emailVerified: true,
        name: 'A',
      }),
    } as unknown as GoogleClient;
    const state = { state: 'same', nonce: 'n', verifier: 'v', keep: false, next: '/dashboard' };
    return new GoogleAuthService(
      prisma,
      google,
      refreshTokens,
      auth(),
      {} as UsersService,
      hub,
    ).callback({ code: 'c', state: 'same' }, state as OAuthState, CLIENT);
  };

  const callers: [string, () => Promise<unknown>][] = [
    ['sign out of all devices', () => auth().signOutAll(USER_ID, CLIENT)],
    [
      'a password change',
      () =>
        auth().changePassword(
          USER_ID,
          { currentPassword: 'old', newPassword: 'new' },
          undefined,
          CLIENT,
        ),
    ],
    [
      'a password reset',
      () =>
        new PasswordResetService(
          prisma,
          passwords,
          breached,
          tokens,
          refreshTokens,
          lockout,
          {} as EmailService,
          {} as RateLimitStore,
          { setContext: jest.fn(), info: jest.fn() } as unknown as PinoLogger,
          hub,
          AUDIT,
        ).reset('a'.repeat(43), 'new', CLIENT),
    ],
    ['Google taking over an unverified account', googleSignIn],
  ];

  it.each(callers)('%s: after the commit', async (_name, run) => {
    await run();

    expect(log).toEqual(['commit', `disconnect ${USER_ID}`]);
  });

  it.each(callers)('%s: not when the transaction fails', async (_name, run) => {
    commitError = new Error('commit failed');

    await expect(run()).rejects.toThrow('commit failed');

    expect(log).toEqual([]);
  });

  it('leaves them open when Google links a verified account, whose sessions go on', async () => {
    sameEmail.emailVerifiedAt = new Date();

    await googleSignIn();

    expect(log).toEqual(['commit']);
  });

  it('closes them after a reset even when clearing the sign-in lockout fails', async () => {
    jest.mocked(lockout.clear).mockRejectedValue(new Error('redis down'));
    const reset = callers[2]?.[1];

    await expect(reset?.()).rejects.toThrow('redis down');

    expect(log).toEqual(['commit', `disconnect ${USER_ID}`]);
  });
});
