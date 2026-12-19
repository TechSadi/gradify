import { createHash, randomBytes } from 'node:crypto';
import { STUDENT_TOKEN_TYPE, TEACHER_TOKEN_TYPE } from '@gradify/shared';
import { Inject, Injectable } from '@nestjs/common';
import jwt from 'jsonwebtoken';
import { AppError } from '../../common/errors/appError';
import { ENV, type Env } from '../../config/env';

const ALGORITHM = 'HS256';
const SECRET_TOKEN_BYTES = 32;
// Hex characters of the participant token's hash that a student token carries.
const BINDING_LENGTH = 16;

export interface AccessClaims {
  userId: string;
  sessionVersion: number;
}

export interface StudentClaims {
  participantId: string;
  sessionId: string;
  /**
   * Which participant token the access token was issued for. Another device taking the
   * participant over replaces the token, so older access tokens stop matching (StudentGuard).
   */
  binding: string;
}

/** A verified access token of either kind, for the Socket.IO handshake. */
export type AnyClaims =
  | ({ typ: typeof TEACHER_TOKEN_TYPE } & AccessClaims)
  | ({ typ: typeof STUDENT_TOKEN_TYPE } & StudentClaims);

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
    return accessClaimsOf(this.verifySigned(token));
  }

  /** For one participant in one session (docs/ARCHITECTURE.md, Student access). */
  signStudent(participant: {
    participantId: string;
    sessionId: string;
    tokenHash: string;
  }): string {
    const claims = {
      typ: STUDENT_TOKEN_TYPE,
      sid: participant.sessionId,
      ph: this.bindingOf(participant.tokenHash),
    };
    return jwt.sign(claims, this.env.JWT_SECRET, {
      algorithm: ALGORITHM,
      subject: participant.participantId,
      expiresIn: this.env.ACCESS_TOKEN_TTL_SECONDS,
    });
  }

  /** Throws TOKEN_EXPIRED for an expired student token and UNAUTHENTICATED for anything else. */
  verifyStudent(token: string): StudentClaims {
    return studentClaimsOf(this.verifySigned(token));
  }

  /**
   * A teacher or a student access token, told apart by its `typ` (the Socket.IO handshake takes
   * both). Throws TOKEN_EXPIRED when expired and UNAUTHENTICATED for anything else.
   */
  verifyAny(token: string): AnyClaims {
    const payload = this.verifySigned(token);
    if (typeof payload !== 'string' && payload['typ'] === STUDENT_TOKEN_TYPE) {
      return { typ: STUDENT_TOKEN_TYPE, ...studentClaimsOf(payload) };
    }
    return { typ: TEACHER_TOKEN_TYPE, ...accessClaimsOf(payload) };
  }

  /** The part of a participant token's hash that binds access tokens to it. */
  bindingOf(tokenHash: string): string {
    return tokenHash.slice(0, BINDING_LENGTH);
  }

  private verifySigned(token: string): string | jwt.JwtPayload {
    try {
      // The algorithm is pinned: "none" and every other algorithm are refused.
      return jwt.verify(token, this.env.JWT_SECRET, { algorithms: [ALGORITHM] });
    } catch (error) {
      if (error instanceof jwt.TokenExpiredError) throw new AppError('TOKEN_EXPIRED');
      throw new AppError('UNAUTHENTICATED', { cause: error });
    }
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

function accessClaimsOf(payload: string | jwt.JwtPayload): AccessClaims {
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

function studentClaimsOf(payload: string | jwt.JwtPayload): StudentClaims {
  if (
    typeof payload === 'string' ||
    payload['typ'] !== STUDENT_TOKEN_TYPE ||
    typeof payload.sub !== 'string' ||
    typeof payload['sid'] !== 'string' ||
    typeof payload['ph'] !== 'string'
  ) {
    throw new AppError('UNAUTHENTICATED');
  }
  return { participantId: payload.sub, sessionId: payload['sid'], binding: payload['ph'] };
}
