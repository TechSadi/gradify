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

type RotateOutcome =
  | { kind: 'rotated'; userId: string; token: IssuedRefreshToken }
  | { kind: 'reused'; userId: string }
  | { kind: 'invalid' };

/**
 * Rotating refresh tokens in families (ARCHITECTURE.md, Tokens and cookies). The database keeps
 * only SHA-256 hashes. A token that comes back after it was used revokes its whole family.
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

  /** Swaps a refresh token for the next one in its family. */
  async rotate(
    raw: string | undefined,
    client: ClientInfo,
  ): Promise<{
    userId: string;
    token: IssuedRefreshToken;
  }> {
    if (!raw || !RAW_TOKEN.test(raw)) throw new AppError('UNAUTHENTICATED');
    const tokenHash = this.tokens.hashToken(raw);

    // Decide inside the transaction, throw after it: a revoked family must stay revoked.
    const outcome = await this.prisma.transaction(async (tx): Promise<RotateOutcome> => {
      const current = await tx.refreshToken.findUnique({ where: { tokenHash } });
      if (!current) return { kind: 'invalid' };

      const revokeFamily = async (): Promise<RotateOutcome> => {
        await tx.refreshToken.deleteMany({ where: { familyId: current.familyId } });
        return { kind: 'reused', userId: current.userId };
      };

      if (current.usedAt) return revokeFamily();
      if (current.expiresAt.getTime() <= Date.now()) return { kind: 'invalid' };

      // Two requests with the same token: the row lock lets one through, the other sees usedAt.
      const claimed = await tx.refreshToken.updateMany({
        where: { id: current.id, usedAt: null },
        data: { usedAt: new Date() },
      });
      if (claimed.count === 0) return revokeFamily();

      const user = await tx.user.findFirst({
        where: { id: current.userId, deletedAt: null },
        select: { id: true },
      });
      if (!user) return { kind: 'invalid' };

      const token = await this.issue(
        tx,
        user.id,
        {
          persistent: current.persistent,
          familyId: current.familyId,
          // "Keep me signed in" lasts 30 days from the last refresh; a session keeps its cap.
          ...(current.persistent ? {} : { expiresAt: current.expiresAt }),
        },
        client,
      );
      return { kind: 'rotated', userId: user.id, token };
    });

    if (outcome.kind === 'reused') {
      this.logger.warn(
        { security: true, userId: outcome.userId },
        'Refresh token reused; its family was revoked',
      );
      throw new AppError('REFRESH_TOKEN_REUSED');
    }
    if (outcome.kind === 'invalid') throw new AppError('UNAUTHENTICATED');
    return { userId: outcome.userId, token: outcome.token };
  }

  /** Signs out one browser. Unknown or missing tokens are fine. */
  async revoke(raw: string | undefined): Promise<void> {
    if (!raw || !RAW_TOKEN.test(raw)) return;
    await this.prisma.refreshToken.deleteMany({
      where: { tokenHash: this.tokens.hashToken(raw) },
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
    await tx.refreshToken.deleteMany({ where: { userId } });
  }

  private expiryFromNow(persistent: boolean): Date {
    const ttlMs = persistent
      ? this.env.REFRESH_TOKEN_TTL_DAYS * DAY_MS
      : SESSION_REFRESH_TTL_HOURS * HOUR_MS;
    return new Date(Date.now() + ttlMs);
  }
}
