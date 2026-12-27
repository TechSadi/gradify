import type { ChangePasswordInput, SignInInput, SignUpInput, UserDTO } from '@gradify/shared';
import { Injectable } from '@nestjs/common';
import { AppError } from '../../common/errors/appError';
import { Prisma } from '../../generated/prisma/client';
import { PrismaService, type Tx } from '../../prisma/prisma.service';
import { SocketHub } from '../../realtime/socketHub';
import { AuditService } from '../audit/audit.service';
import { toUserDTO } from '../users/users.serializer';
import { type ActiveUser, UsersService } from '../users/users.service';
import { BreachedPasswords } from './breached';
import { CredentialsService } from './credentials';
import { LockoutService } from './lockout';
import { PasswordService } from './password';
import { type ClientInfo, type IssuedRefreshToken, RefreshTokenService } from './refresh';
import { TokensService } from './tokens';
import { EmailVerificationService, type IssuedCode } from './verify';

/** A signed-in teacher: the body for the client and the refresh token for its cookie. */
export interface AuthSession {
  accessToken: string;
  user: UserDTO;
  refreshToken: IssuedRefreshToken;
}

@Injectable()
export class AuthService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly users: UsersService,
    private readonly passwords: PasswordService,
    private readonly breached: BreachedPasswords,
    private readonly tokens: TokensService,
    private readonly refreshTokens: RefreshTokenService,
    private readonly lockout: LockoutService,
    private readonly verification: EmailVerificationService,
    private readonly credentials: CredentialsService,
    private readonly hub: SocketHub,
    private readonly audit: AuditService,
  ) {}

  /**
   * Creates an unverified teacher, signs them in for this browser session and emails a code
   * once the transaction has committed.
   */
  async signUp(input: SignUpInput, client: ClientInfo): Promise<AuthSession> {
    this.breached.assertNotBreached(input.password);
    if (
      await this.prisma.user.findUnique({ where: { email: input.email }, select: { id: true } })
    ) {
      throw new AppError('EMAIL_TAKEN');
    }
    const passwordHash = await this.passwords.hash(input.password);

    let issued: IssuedCode | undefined;
    let session: AuthSession;
    try {
      session = await this.prisma.transaction(async (tx) => {
        const { id } = await tx.user.create({
          data: {
            name: input.name,
            email: input.email,
            school: input.school ?? null,
            passwordHash,
            passwordChangedAt: new Date(),
            lastLoginAt: new Date(),
          },
          select: { id: true },
        });
        // Sign-up has no "Keep me signed in": a session family.
        const refreshToken = await this.refreshTokens.issue(tx, id, { persistent: false }, client);
        issued = await this.verification.issue(tx, id);
        await this.recordSignIn(tx, id, 'signup', client);
        return this.sessionFor(tx, id, refreshToken);
      });
    } catch (error) {
      // Two sign-ups with one email at the same moment.
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        throw new AppError('EMAIL_TAKEN', { cause: error });
      }
      throw error;
    }
    if (issued) this.verification.send(session.user.email, issued);
    return session;
  }

  /**
   * One answer for an unknown email, a wrong password and an account without a password,
   * with the same Argon2 and database work in each case.
   */
  async signIn(input: SignInInput, client: ClientInfo): Promise<AuthSession> {
    await this.lockout.assertNotLocked(input.email);

    const user = await this.prisma.user.findFirst({
      where: { email: input.email, deletedAt: null },
      select: { id: true, passwordHash: true },
    });
    const valid = user?.passwordHash
      ? await this.passwords.verify(user.passwordHash, input.password)
      : await this.passwords.verifyDummy(input.password);

    if (!user || !valid) {
      await this.lockout.recordFailure(input.email);
      await this.recordFailedSignIn(user?.id ?? null, client);
      throw new AppError('INVALID_CREDENTIALS');
    }
    await this.lockout.clear(input.email);

    return this.prisma.transaction(async (tx) => {
      await this.updateIfPasswordUnchanged(tx, user, { lastLoginAt: new Date() });
      const refreshToken = await this.refreshTokens.issue(
        tx,
        user.id,
        { persistent: input.keepSignedIn },
        client,
      );
      await this.recordSignIn(tx, user.id, 'password', client);
      return this.sessionFor(tx, user.id, refreshToken);
    });
  }

  refresh(raw: string | undefined, client: ClientInfo): Promise<AuthSession> {
    return this.refreshTokens.rotate(raw, client, (tx, userId, token) =>
      this.sessionFor(tx, userId, token),
    );
  }

  signOut(raw: string | undefined): Promise<void> {
    return this.refreshTokens.revoke(raw);
  }

  /**
   * Ends every session: access tokens with the old version and all refresh tokens stop working,
   * and open sockets are closed.
   */
  async signOutAll(userId: string, client: ClientInfo = {}): Promise<void> {
    await this.prisma.transaction(async (tx) => {
      await tx.user.update({ where: { id: userId }, data: { sessionVersion: { increment: 1 } } });
      await this.refreshTokens.revokeAll(tx, userId);
      await this.audit.record(tx, {
        actorType: 'teacher',
        actorId: userId,
        action: 'auth.signout_all',
        targetType: 'user',
        targetId: userId,
        client,
      });
    });
    this.hub.disconnectTeacher(userId);
  }

  /**
   * Signs out every other device: bumps the session version and replaces all refresh tokens
   * with one new session for this browser, keeping its "Keep me signed in". Open sockets are
   * closed, this browser's too: it connects again with its new token. Wrong current passwords
   * count towards the sign-in lockout.
   */
  async changePassword(
    userId: string,
    input: ChangePasswordInput,
    currentRefresh: string | undefined,
    client: ClientInfo,
  ): Promise<AuthSession> {
    const user = await this.prisma.user.findFirst({
      where: { id: userId, deletedAt: null },
      select: { id: true, email: true, passwordHash: true },
    });
    if (!user) throw new AppError('UNAUTHENTICATED');
    await this.credentials.assertPassword(user, input.currentPassword);
    this.breached.assertNotBreached(input.newPassword, 'newPassword');

    const persistent = await this.refreshTokens.isPersistent(currentRefresh, user.id);
    const passwordHash = await this.passwords.hash(input.newPassword);
    const session = await this.prisma.transaction(async (tx) => {
      await this.updateIfPasswordUnchanged(tx, user, {
        passwordHash,
        passwordChangedAt: new Date(),
        sessionVersion: { increment: 1 },
      });
      await this.refreshTokens.revokeAll(tx, user.id);
      const refreshToken = await this.refreshTokens.issue(tx, user.id, { persistent }, client);
      return this.sessionFor(tx, user.id, refreshToken);
    });
    this.hub.disconnectTeacher(user.id);
    return session;
  }

  /** Checks the code; returns the teacher, now verified (also when they already were). */
  async verifyEmail(userId: string, code: string): Promise<UserDTO> {
    return toUserDTO(await this.verification.verify(userId, code));
  }

  resendVerification(userId: string): Promise<void> {
    return this.verification.resend(userId);
  }

  /** The session for a teacher just signed in inside `tx` (also used by Google sign-in). */
  async sessionFor(tx: Tx, userId: string, refreshToken: IssuedRefreshToken): Promise<AuthSession> {
    return this.session(await this.mustFind(userId, tx), refreshToken);
  }

  /** Audits a sign-in, in the transaction that starts its session (also used by Google sign-in). */
  recordSignIn(
    tx: Tx,
    userId: string,
    method: 'password' | 'signup' | 'google',
    client: ClientInfo,
  ): Promise<void> {
    return this.audit.record(tx, {
      actorType: 'teacher',
      actorId: userId,
      action: 'auth.signin',
      targetType: 'user',
      targetId: userId,
      metadata: { method },
      client,
    });
  }

  /**
   * Audits a wrong password, for an unknown email too (`userId` null) and with the same queries,
   * so the time taken doesn't tell them apart. Never the typed email. The lock makes an account
   * deletion wait for this row and anonymise it; an account already gone counts as unknown.
   */
  private recordFailedSignIn(userId: string | null, client: ClientInfo): Promise<void> {
    return this.prisma.transaction(async (tx) => {
      const [account] = await tx.$queryRaw<{ id: string }[]>`
        SELECT id FROM users WHERE id = ${userId}::uuid FOR KEY SHARE`;
      await this.audit.record(tx, {
        actorType: 'teacher',
        actorId: account?.id ?? null,
        action: 'auth.signin_failed',
        targetType: 'user',
        targetId: account?.id ?? 'unknown',
        client,
      });
    });
  }

  /**
   * For requests allowed by a password that was checked before this transaction. A reset or
   * change saved in between made that password an old one, so the request is refused. The update
   * waits for one that is still being saved, then compares again.
   */
  private async updateIfPasswordUnchanged(
    tx: Tx,
    user: { id: string; passwordHash: string | null },
    data: Prisma.UserUpdateManyMutationInput,
  ): Promise<void> {
    const { count } = await tx.user.updateMany({
      where: { id: user.id, passwordHash: user.passwordHash, deletedAt: null },
      data,
    });
    if (count === 0) throw new AppError('INVALID_CREDENTIALS');
  }

  private session(user: ActiveUser, refreshToken: IssuedRefreshToken): AuthSession {
    return { accessToken: this.tokens.signAccess(user), user: toUserDTO(user), refreshToken };
  }

  private async mustFind(id: string, tx: Tx): Promise<ActiveUser> {
    const user = await this.users.findActive(id, tx);
    if (!user) throw new AppError('UNAUTHENTICATED');
    return user;
  }
}
