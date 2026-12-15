import { randomUUID } from 'node:crypto';
import { SESSION_REFRESH_TTL_HOURS } from '@gradify/shared';
import { Inject, Injectable } from '@nestjs/common';
import { PinoLogger } from 'nestjs-pino';
import { AppError } from '../../common/errors/appError';
import { ENV, type Env } from '../../config/env';
import { PrismaService, type Tx } from '../../prisma/prisma.service';
import { TokensService } from './tokens';

/** Where a sign-in came from, kept with the token for the teacher's own records. */
export interface ClientInfo {
  ip?: string | undefined;
  userAgent?: string | undefined;
}

export interface IssuedRefreshToken {
  raw: string;
  persistent: boolean;
}

const RAW_TOKEN = /^[A-Za-z0-9_-]{43}$/;
const MAX_USER_AGENT_LENGTH = 512;
const DAY_MS = 86_400_000;
const HOUR_MS = 3_600_000;
/**
 * A token used this recently may come back: another tab refreshing at the same moment, or a page
 * reloaded before the answer (and its new cookie) arrived. Later than this it counts as theft.
 */
export const REFRESH_REUSE_GRACE_MS = 10_000;

type RotateOutcome<T> =
  { kind: 'rotated'; result: T } | { kind: 'reused'; userId: string } | { kind: 'invalid' };

/**
 * Rotating refresh tokens in families (ARCHITECTURE.md, Tokens and cookies). The database keeps
 * only SHA-256 hashes. A token that comes back after it was used (and the short grace period)
 * revokes its whole family. Everything that adds or removes tokens of a teacher who is already
 * signed in locks their user row first, so a refresh can't slip a new token past a sign-out.
 */
@Injectable()
export class RefreshTokenService {
  constructor(
    @Inject(ENV) private readonly env: Pick<Env, 'REFRESH_TOKEN_TTL_DAYS'>,
    private readonly prisma: PrismaService,
    private readonly tokens: TokensService,
    private readonly logger: PinoLogger,
  ) {
    this.logger.setContext(RefreshTokenService.name);
  }

  /** Starts a new family (a sign-in) or continues one (a rotation). */
  async issue(
    tx: Tx,
    userId: string,
    options: { persistent: boolean; familyId?: string; expiresAt?: Date },
    client: ClientInfo,
  ): Promise<IssuedRefreshToken> {
    const { raw, hash } = this.tokens.newRefreshToken();
    await tx.refreshToken.create({
      data: {
        userId,
        familyId: options.familyId ?? randomUUID(),
        tokenHash: hash,
        persistent: options.persistent,
        expiresAt: options.expiresAt ?? this.expiryFromNow(options.persistent),
        ip: client.ip ?? null,
        userAgent: client.userAgent?.slice(0, MAX_USER_AGENT_LENGTH) ?? null,
      },
    });
    return { raw, persistent: options.persistent };
  }

  /**
   * Swaps a refresh token for the next one in its family. `finish` builds the answer in the same
   * transaction: when it fails nothing was rotated, and the browser can try again.
   */
  async rotate<T>(
    raw: string | undefined,
    client: ClientInfo,
    finish: (tx: Tx, userId: string, token: IssuedRefreshToken) => Promise<T>,
  ): Promise<T> {
    if (!raw || !RAW_TOKEN.test(raw)) throw new AppError('UNAUTHENTICATED');
    const tokenHash = this.tokens.hashToken(raw);

    // Decide inside the transaction, throw after it: a revoked family must stay revoked.
    const outcome = await this.prisma.transaction(async (tx): Promise<RotateOutcome<T>> => {
      const owner = await tx.refreshToken.findUnique({
        where: { tokenHash },
        select: { userId: true },
      });
      if (!owner || !(await this.lockUser(tx, owner.userId))) return { kind: 'invalid' };
      // Read after the lock: a sign-out or another refresh may have just finished.
      const current = await tx.refreshToken.findUnique({ where: { tokenHash } });
      if (!current) return { kind: 'invalid' };

      if (current.usedAt && Date.now() - current.usedAt.getTime() > REFRESH_REUSE_GRACE_MS) {
        await tx.refreshToken.deleteMany({ where: { familyId: current.familyId } });
        return { kind: 'reused', userId: current.userId };
      }
      if (current.expiresAt.getTime() <= Date.now()) return { kind: 'invalid' };

      // The grace period runs from the first use.
      if (!current.usedAt) {
        await tx.refreshToken.update({ where: { id: current.id }, data: { usedAt: new Date() } });
      }

      const token = await this.issue(
        tx,
        current.userId,
        {
          persistent: current.persistent,
          familyId: current.familyId,
          // "Keep me signed in" lasts 30 days from the last refresh; a session keeps its cap.
          ...(current.persistent ? {} : { expiresAt: current.expiresAt }),
        },
        client,
      );
      return { kind: 'rotated', result: await finish(tx, current.userId, token) };
    });

    if (outcome.kind === 'reused') {
      this.logger.warn(
        { security: true, userId: outcome.userId },
        'Refresh token reused; its family was revoked',
      );
      throw new AppError('REFRESH_TOKEN_REUSED');
    }
    if (outcome.kind === 'invalid') throw new AppError('UNAUTHENTICATED');
    return outcome.result;
  }

  /**
   * Signs out one browser: its whole family, so a copy of the token that someone else already
   * swapped stops working too. Unknown or missing tokens are fine.
   */
  async revoke(raw: string | undefined): Promise<void> {
    if (!raw || !RAW_TOKEN.test(raw)) return;
    const tokenHash = this.tokens.hashToken(raw);
    await this.prisma.transaction(async (tx) => {
      const token = await tx.refreshToken.findUnique({
        where: { tokenHash },
        select: { userId: true, familyId: true },
      });
      if (!token) return;
      await this.lockUser(tx, token.userId);
      await tx.refreshToken.deleteMany({ where: { familyId: token.familyId } });
    });
  }

  /** Whether this browser's token (if it is the teacher's own) was "Keep me signed in". */
  async isPersistent(raw: string | undefined, userId: string): Promise<boolean> {
    if (!raw || !RAW_TOKEN.test(raw)) return false;
    const token = await this.prisma.refreshToken.findUnique({
      where: { tokenHash: this.tokens.hashToken(raw) },
      select: { userId: true, persistent: true },
    });
    return token?.userId === userId && token.persistent;
  }

  /**
   * Whose live refresh token this is (unused, not expired), without rotating it; null for
   * anything else. For a request that only needs to know who this browser is signed in as.
   */
  async ownerOf(raw: string | undefined): Promise<string | null> {
    if (!raw || !RAW_TOKEN.test(raw)) return null;
    const token = await this.prisma.refreshToken.findUnique({
      where: { tokenHash: this.tokens.hashToken(raw) },
      select: { userId: true, usedAt: true, expiresAt: true },
    });
    if (!token || token.usedAt || token.expiresAt.getTime() <= Date.now()) return null;
    return token.userId;
  }

  async revokeAll(tx: Tx, userId: string): Promise<void> {
    await this.lockUser(tx, userId);
    await tx.refreshToken.deleteMany({ where: { userId } });
  }

  /**
   * Holds the teacher's row until the transaction ends; false when the account is gone. The mode
   * doesn't block inserts that only point at the teacher.
   */
  private async lockUser(tx: Tx, userId: string): Promise<boolean> {
    const rows = await tx.$queryRaw<unknown[]>`
      SELECT 1 FROM users WHERE id = ${userId}::uuid AND deleted_at IS NULL FOR NO KEY UPDATE`;
    return rows.length > 0;
  }

  private expiryFromNow(persistent: boolean): Date {
    const ttlMs = persistent
      ? this.env.REFRESH_TOKEN_TTL_DAYS * DAY_MS
      : SESSION_REFRESH_TTL_HOURS * HOUR_MS;
    return new Date(Date.now() + ttlMs);
  }
}
