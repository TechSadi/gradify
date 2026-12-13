import { type GoogleCallbackQuery, safeNextPath } from '@gradify/shared';
import { Injectable } from '@nestjs/common';
import { Prisma } from '../../../generated/prisma/client';
import { PrismaService, type Tx } from '../../../prisma/prisma.service';
import { type AuthSession, AuthService } from '../auth.service';
import { type ClientInfo, RefreshTokenService } from '../refresh';
import { type GoogleIdentity, GoogleClient, GoogleSignInError } from './google.client';
import { decideGoogleLink, type LinkCandidate } from './google.linking';
import {
  decodeOAuthState,
  encodeOAuthState,
  newOAuthState,
  pkceChallenge,
  sameSecret,
} from './oauthState';

const CANDIDATE_SELECT = {
  id: true,
  deletedAt: true,
  emailVerifiedAt: true,
  oauthAccounts: { where: { provider: 'google' }, select: { providerUserId: true } },
} as const;

type CandidateRow = Prisma.UserGetPayload<{ select: typeof CANDIDATE_SELECT }>;

const toCandidate = ({ oauthAccounts, ...user }: CandidateRow): LinkCandidate => ({
  ...user,
  googleSubs: oauthAccounts.map((account) => account.providerUserId),
});

/**
 * Sign in with Google: authorization code + PKCE + state + nonce (docs/ARCHITECTURE.md,
 * Endpoints). Every failure is a GoogleSignInError.
 */
@Injectable()
export class GoogleAuthService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly google: GoogleClient,
    private readonly refreshTokens: RefreshTokenService,
    private readonly auth: AuthService,
  ) {}

  get configured(): boolean {
    return this.google.configured;
  }

  /** Where to send the browser, and the `gr_oauth` value it must bring back. */
  start(next: string | undefined, keep: boolean): { url: string; cookie: string } {
    const state = newOAuthState(safeNextPath(next), keep);
    const url = this.google.authorizationUrl({
      state: state.state,
      nonce: state.nonce,
      challenge: pkceChallenge(state.verifier),
    });
    return { url, cookie: encodeOAuthState(state) };
  }

  /** Finishes the sign-in Google sent back: a session and the page to land on. */
  async callback(
    query: GoogleCallbackQuery,
    rawCookie: unknown,
    client: ClientInfo,
  ): Promise<{ session: AuthSession; next: string }> {
    const state = decodeOAuthState(rawCookie);
    if (!state) throw new GoogleSignInError('state_cookie_missing');
    if (query.error) throw new GoogleSignInError('google_returned_error');
    if (!query.code || !query.state) throw new GoogleSignInError('callback_incomplete');
    if (!sameSecret(query.state, state.state)) throw new GoogleSignInError('state_mismatch');

    const idToken = await this.google.exchangeCode(query.code, state.verifier);
    const identity = await this.google.verifyIdToken(idToken, state.nonce);

    try {
      const session = await this.prisma.transaction(async (tx) => {
        const userId = await this.applyLink(tx, identity);
        const refreshToken = await this.refreshTokens.issue(
          tx,
          userId,
          { persistent: state.keep },
          client,
        );
        return this.auth.sessionFor(tx, userId, refreshToken);
      });
      // Checked again: the cookie is the browser's to change.
      return { session, next: safeNextPath(state.next) };
    } catch (error) {
      // Two sign-ins creating or linking the same account at once.
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        throw new GoogleSignInError('concurrent_link', { cause: error });
      }
      throw error;
    }
  }

  /** Applies the linking rules (google.linking.ts); returns the account to sign in. */
  private async applyLink(tx: Tx, identity: GoogleIdentity): Promise<string> {
    const providerKey = { provider: 'google', providerUserId: identity.sub } as const;
    // One after the other: a transaction has a single connection.
    const account = await tx.oauthAccount.findUnique({
      where: { provider_providerUserId: providerKey },
      select: { user: { select: CANDIDATE_SELECT } },
    });
    const sameEmail = await tx.user.findUnique({
      where: { email: identity.email },
      select: CANDIDATE_SELECT,
    });
    const decision = decideGoogleLink({
      identity,
      linked: account ? toCandidate(account.user) : null,
      sameEmail: sameEmail ? toCandidate(sameEmail) : null,
    });
    const now = new Date();

    switch (decision.kind) {
      case 'refuse':
        throw new GoogleSignInError(decision.reason);

      case 'signIn':
        await tx.oauthAccount.update({
          where: { provider_providerUserId: providerKey },
          data: { email: identity.email },
        });
        await tx.user.update({ where: { id: decision.userId }, data: { lastLoginAt: now } });
        return decision.userId;

      case 'link':
        await tx.oauthAccount.create({
          data: { ...providerKey, userId: decision.userId, email: identity.email },
        });
        await tx.user.update({
          where: { id: decision.userId },
          data: {
            lastLoginAt: now,
            // An unverified account: Google has now proved who owns the address, and the
            // password, with every session started with it, goes.
            ...(decision.resetPassword && {
              emailVerifiedAt: now,
              passwordHash: null,
              sessionVersion: { increment: 1 },
            }),
          },
        });
        if (decision.resetPassword) {
          await this.refreshTokens.revokeAll(tx, decision.userId);
          await tx.emailCode.deleteMany({ where: { userId: decision.userId } });
        }
        return decision.userId;

      case 'create': {
        const { id } = await tx.user.create({
          data: {
            email: identity.email,
            name: decision.name,
            emailVerifiedAt: now,
            lastLoginAt: now,
            oauthAccounts: {
              create: { provider: 'google', providerUserId: identity.sub, email: identity.email },
            },
          },
          select: { id: true },
        });
        return id;
      }
    }
  }
}
