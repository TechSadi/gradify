import { createHash, randomBytes } from 'node:crypto';
import { TEACHER_TOKEN_TYPE } from '@gradify/shared';
import { Inject, Injectable } from '@nestjs/common';
import jwt from 'jsonwebtoken';
import { AppError } from '../../common/errors/appError';
import { ENV, type Env } from '../../config/env';

const ALGORITHM = 'HS256';
const SECRET_TOKEN_BYTES = 32;

export interface AccessClaims {
  userId: string;
  sessionVersion: number;
}

@Injectable()
export class TokensService {
  constructor(
    @Inject(ENV) private readonly env: Pick<Env, 'JWT_SECRET' | 'ACCESS_TOKEN_TTL_SECONDS'>,
  ) {}

  signAccess(user: { id: string; sessionVersion: number }): string {
    return jwt.sign({ typ: TEACHER_TOKEN_TYPE, sv: user.sessionVersion }, this.env.JWT_SECRET, {
      algorithm: ALGORITHM,
      subject: user.id,
      expiresIn: this.env.ACCESS_TOKEN_TTL_SECONDS,
    });
  }

  /** Throws TOKEN_EXPIRED for an expired teacher token and UNAUTHENTICATED for anything else. */
  verifyAccess(token: string): AccessClaims {
    let payload: string | jwt.JwtPayload;
    try {
      // The algorithm is pinned: "none" and every other algorithm are refused.
      payload = jwt.verify(token, this.env.JWT_SECRET, { algorithms: [ALGORITHM] });
    } catch (error) {
      if (error instanceof jwt.TokenExpiredError) throw new AppError('TOKEN_EXPIRED');
      throw new AppError('UNAUTHENTICATED', { cause: error });
    }
    if (
      typeof payload === 'string' ||
      payload['typ'] !== TEACHER_TOKEN_TYPE ||
      typeof payload.sub !== 'string' ||
      !Number.isInteger(payload['sv']) ||
      payload['sv'] < 0
    ) {
      throw new AppError('UNAUTHENTICATED');
    }
    return { userId: payload.sub, sessionVersion: payload['sv'] as number };
  }

  /**
   * 32 random bytes in base64url (43 characters) for a refresh cookie or a reset link, and the
   * SHA-256 that is all the database keeps.
   */
  newSecretToken(): { raw: string; hash: string } {
    const raw = randomBytes(SECRET_TOKEN_BYTES).toString('base64url');
    return { raw, hash: this.hashToken(raw) };
  }

  newRefreshToken(): { raw: string; hash: string } {
    return this.newSecretToken();
  }

  hashToken(raw: string): string {
    return createHash('sha256').update(raw).digest('hex');
  }
}
