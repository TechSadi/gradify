import { createHmac, hkdfSync, randomInt, timingSafeEqual } from 'node:crypto';
import {
  EMAIL_CODE_LENGTH,
  EMAIL_CODE_MAX_ATTEMPTS,
  EMAIL_CODE_RESEND_COOLDOWN_SEC,
  EMAIL_CODE_TTL_MIN,
  VERIFY_EMAIL_RATE_LIMIT,
} from '@gradify/shared';
import { Inject, Injectable } from '@nestjs/common';
import { AppError } from '../../common/errors/appError';
import { refuseIfOver } from '../../common/guards/rateLimit.guard';
import { ENV, type Env } from '../../config/env';
import { RATE_LIMIT_STORE, type RateLimitStore, rateLimitKey } from '../../lib/redis';
import { PrismaService, type Tx } from '../../prisma/prisma.service';
import { EmailService } from '../email/email.service';
import { type ActiveUser, UsersService } from '../users/users.service';

const PURPOSE = 'verify_email';
const TTL_MS = EMAIL_CODE_TTL_MIN * 60_000;
const COOLDOWN_MS = EMAIL_CODE_RESEND_COOLDOWN_SEC * 1000;

/** The HMAC key for codes, derived from JWT_SECRET so it needs no variable of its own. */
export function verificationKey(jwtSecret: string): Buffer {
  return Buffer.from(hkdfSync('sha256', jwtSecret, '', 'gradify:email-code', 32));
}

/**
 * Keyed, so a leaked table can't be reversed by hashing all million codes. The user id keeps
 * equal codes of two teachers from having equal hashes.
 */
export function hashCode(key: Buffer, userId: string, code: string): string {
  return createHmac('sha256', key).update(`${userId}:${code}`).digest('hex');
}

export function generateCode(): string {
  return String(randomInt(0, 10 ** EMAIL_CODE_LENGTH)).padStart(EMAIL_CODE_LENGTH, '0');
}

/** A code that was stored and still has to be emailed (after the transaction commits). */
export interface IssuedCode {
  userId: string;
  code: string;
}

/**
 * Email verification with 6-digit codes: hashed, 15 min, 5 tries, 60 s between sends, and
 * 10 verify or resend calls per account per 15 min (docs/SECURITY.md › Authentication).
 */
@Injectable()
export class EmailVerificationService {
  private readonly key: Buffer;

  constructor(
    private readonly prisma: PrismaService,
    private readonly users: UsersService,
    private readonly email: EmailService,
    @Inject(RATE_LIMIT_STORE) private readonly store: RateLimitStore,
    @Inject(ENV) env: Pick<Env, 'JWT_SECRET'>,
  ) {
    this.key = verificationKey(env.JWT_SECRET);
  }

  /** Replaces the teacher's code with a new one, in the caller's transaction. */
  async issue(tx: Tx, userId: string): Promise<IssuedCode> {
    const code = generateCode();
    await tx.emailCode.deleteMany({ where: { userId, purpose: PURPOSE } });
    await tx.emailCode.create({
      data: {
        userId,
        purpose: PURPOSE,
        codeHash: hashCode(this.key, userId, code),
        expiresAt: new Date(Date.now() + TTL_MS),
      },
    });
    return { userId, code };
  }

  /** Call once the transaction that issued the code has committed. Doesn't wait for the send. */
  send(to: string, { userId, code }: IssuedCode): void {
    void this.email.sendVerificationCode({ to, userId, code });
  }

  async verify(userId: string, code: string): Promise<ActiveUser> {
    await this.countCall(userId);
    const user = await this.mustFind(userId);
    if (user.emailVerifiedAt) return user;

    const active = await this.activeCode(userId);
    if (!active || active.expiresAt.getTime() <= Date.now()) throw new AppError('CODE_EXPIRED');

    // Counted in one statement, so parallel guesses can't get past the limit.
    const [counted] = await this.prisma.$queryRaw<{ attempts: number }[]>`
      UPDATE email_codes SET attempts = attempts + 1
      WHERE id = ${active.id}::uuid AND attempts < ${EMAIL_CODE_MAX_ATTEMPTS} AND used_at IS NULL
      RETURNING attempts`;
    if (!counted) throw new AppError('TOO_MANY_ATTEMPTS');

    const expected = Buffer.from(active.codeHash, 'hex');
    const given = Buffer.from(hashCode(this.key, userId, code), 'hex');
    if (expected.length !== given.length || !timingSafeEqual(expected, given)) {
      throw new AppError(
        counted.attempts >= EMAIL_CODE_MAX_ATTEMPTS ? 'TOO_MANY_ATTEMPTS' : 'CODE_INVALID',
      );
    }

    return this.prisma.transaction(async (tx) => {
      const used = await tx.emailCode.updateMany({
        where: { id: active.id, usedAt: null },
        data: { usedAt: new Date() },
      });
      if (used.count === 0) throw new AppError('CODE_EXPIRED');
      await tx.user.update({ where: { id: userId }, data: { emailVerifiedAt: new Date() } });
      return this.mustFind(userId, tx);
    });
  }

  async resend(userId: string): Promise<void> {
    await this.countCall(userId);
    const user = await this.mustFind(userId);
    if (user.emailVerifiedAt) return;

    const latest = await this.activeCode(userId);
    if (latest) {
      const sentAt = latest.expiresAt.getTime() - TTL_MS;
      const waitMs = sentAt + COOLDOWN_MS - Date.now();
      if (waitMs > 0) throw new AppError('RATE_LIMITED', { retryAfterMs: waitMs });
    }

    const issued = await this.prisma.transaction((tx) => this.issue(tx, userId));
    this.send(user.email, issued);
  }

  /** Per account, so it is counted here: the global RateLimitGuard runs before sign-in is known. */
  private async countCall(userId: string): Promise<void> {
    const { max, windowMs } = VERIFY_EMAIL_RATE_LIMIT;
    refuseIfOver(await this.store.hit(rateLimitKey('verify-email', userId), max, windowMs));
  }

  private activeCode(userId: string) {
    return this.prisma.emailCode.findFirst({
      where: { userId, purpose: PURPOSE, usedAt: null },
      orderBy: { expiresAt: 'desc' },
    });
  }

  private async mustFind(userId: string, db?: Tx): Promise<ActiveUser> {
    const user = await this.users.findActive(userId, db);
    if (!user) throw new AppError('UNAUTHENTICATED');
    return user;
  }
}
