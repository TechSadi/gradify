import {
  FORGOT_PASSWORD_EMAIL_RATE_LIMIT,
  PASSWORD_RESET_TTL_MIN,
  RESET_TOKEN_LENGTH,
} from '@gradify/shared';
import { Inject, Injectable } from '@nestjs/common';
import { PinoLogger } from 'nestjs-pino';
import { AppError } from '../../common/errors/appError';
import { refuseIfOver } from '../../common/guards/rateLimit.guard';
import { RATE_LIMIT_STORE, type RateLimitStore, rateLimitKey } from '../../lib/redis';
import { PrismaService } from '../../prisma/prisma.service';
import { SocketHub } from '../../realtime/socketHub';
import { AuditService } from '../audit/audit.service';
import { EmailService } from '../email/email.service';
import { BreachedPasswords } from './breached';
import { LockoutService } from './lockout';
import { PasswordService } from './password';
import { type ClientInfo, RefreshTokenService } from './refresh';
import { TokensService } from './tokens';

const TTL_MS = PASSWORD_RESET_TTL_MIN * 60_000;
const RAW_TOKEN = new RegExp(`^[A-Za-z0-9_-]{${RESET_TOKEN_LENGTH}}$`);

/**
 * Forgot and reset password (docs/SECURITY.md › Authentication): a 32-byte token sent in the
 * link's URL fragment, stored as SHA-256, valid 30 minutes, single use. Only the newest link
 * of an account works. A reset ends every session.
 */
@Injectable()
export class PasswordResetService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly passwords: PasswordService,
    private readonly breached: BreachedPasswords,
    private readonly tokens: TokensService,
    private readonly refreshTokens: RefreshTokenService,
    private readonly lockout: LockoutService,
    private readonly email: EmailService,
    @Inject(RATE_LIMIT_STORE) private readonly store: RateLimitStore,
    private readonly logger: PinoLogger,
    private readonly hub: SocketHub,
    private readonly audit: AuditService,
  ) {
    this.logger.setContext(PasswordResetService.name);
  }

  /**
   * Counts the request against the email (every email, with or without an account), then
   * looks the account up and sends the link in the background. The answer is the same, and
   * as fast, whether or not the account exists.
   */
  async request(email: string): Promise<void> {
    const { max, windowMs } = FORGOT_PASSWORD_EMAIL_RATE_LIMIT;
    refuseIfOver(await this.store.hit(rateLimitKey('forgot-email', email), max, windowMs));
    void this.issueAndSend(email).catch((error: unknown) => {
      const errorCode = error instanceof Error ? error.name : 'Unknown';
      this.logger.error({ errorCode }, 'Password reset link not issued');
    });
  }

  /** Sets the new password, ends every session and closes open sockets. Throws RESET_TOKEN_INVALID for a bad link. */
  async reset(raw: string, password: string, client: ClientInfo): Promise<void> {
    if (!RAW_TOKEN.test(raw)) throw new AppError('RESET_TOKEN_INVALID');
    this.breached.assertNotBreached(password);

    const tokenHash = this.tokens.hashToken(raw);
    const found = await this.prisma.passwordReset.findUnique({ where: { tokenHash } });
    if (!found || found.usedAt || found.expiresAt.getTime() <= Date.now()) {
      throw new AppError('RESET_TOKEN_INVALID');
    }
    const passwordHash = await this.passwords.hash(password);

    const email = await this.prisma.transaction(async (tx) => {
      // Claimed in one statement, so two requests with one link can't both get through.
      const claimed = await tx.passwordReset.updateMany({
        where: { id: found.id, usedAt: null, expiresAt: { gt: new Date() } },
        data: { usedAt: new Date() },
      });
      if (claimed.count === 0) throw new AppError('RESET_TOKEN_INVALID');

      const user = await tx.user.findFirst({
        where: { id: found.userId, deletedAt: null },
        select: { id: true },
      });
      if (!user) throw new AppError('RESET_TOKEN_INVALID');

      const updated = await tx.user.update({
        where: { id: user.id },
        data: { passwordHash, passwordChangedAt: new Date(), sessionVersion: { increment: 1 } },
        select: { email: true },
      });
      await this.refreshTokens.revokeAll(tx, user.id);
      await tx.passwordReset.deleteMany({ where: { userId: user.id, id: { not: found.id } } });
      await this.audit.record(tx, {
        actorType: 'teacher',
        actorId: user.id,
        action: 'auth.password_reset',
        targetType: 'user',
        targetId: user.id,
        client,
      });
      return updated.email;
    });
    this.hub.disconnectTeacher(found.userId);

    // They proved they own the email: a sign-in lock has done its job.
    await this.lockout.clear(email);
    await this.lockout.unlock(email);
    this.logger.info({ security: true, userId: found.userId }, 'Password reset');
  }

  private async issueAndSend(email: string): Promise<void> {
    const user = await this.prisma.user.findFirst({
      where: { email, deletedAt: null },
      select: { id: true, email: true },
    });
    if (!user) return;

    const { raw, hash } = this.tokens.newSecretToken();
    await this.prisma.transaction(async (tx) => {
      await tx.passwordReset.deleteMany({ where: { userId: user.id, usedAt: null } });
      await tx.passwordReset.create({
        data: { userId: user.id, tokenHash: hash, expiresAt: new Date(Date.now() + TTL_MS) },
      });
    });
    await this.email.sendPasswordReset({ to: user.email, userId: user.id, token: raw });
  }
}
