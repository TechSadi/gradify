import { type GoogleCallbackQuery, safeNextPath } from '@gradify/shared';
import { Injectable } from '@nestjs/common';
import { AppError } from '../../../common/errors/appError';
import { Prisma } from '../../../generated/prisma/client';
import { PrismaService, type Tx } from '../../../prisma/prisma.service';
import { SocketHub } from '../../../realtime/socketHub';
import { type ActiveUser, UsersService } from '../../users/users.service';
import { type AuthSession, AuthService } from '../auth.service';
import { type ClientInfo, RefreshTokenService } from '../refresh';
import { type GoogleIdentity, GoogleClient, GoogleSignInError } from './google.client';
import { decideGoogleLink, type LinkCandidate } from './google.linking';
import {
  encodeOAuthState,
  newOAuthState,
  type OAuthState,
  pkceChallenge,
  sameSecret,
} from './oauthState';

/** Where Settings links Google from, and comes back to. */
export const SETTINGS_PROFILE_PATH = '/settings?tab=profile';
/** The GoogleSignInError reason for a Google account that another teacher already linked. */
export const GOOGLE_ACCOUNT_TAKEN = 'google_account_taken';

/** What a callback did: signed a teacher in, or linked Google to the signed-in teacher. */
export type CallbackOutcome =
  { kind: 'signedIn'; session: AuthSession; next: string } | { kind: 'linked' };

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
    private readonly users: UsersService,
    private readonly hub: SocketHub,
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

  /**
   * Starts linking Google to a signed-in teacher from Settings. One Google account per teacher:
   * a teacher who has one disconnects it first.
   */
  async startLink(userId: string): Promise<{ url: string; cookie: string }> {
    const user = await this.users.findActive(userId);
    if (!user) throw new AppError('UNAUTHENTICATED');
    if (user.googleEmail !== null) {
      throw new AppError('VALIDATION_ERROR', { message: 'A Google account is already connected.' });
    }
    const state = newOAuthState(SETTINGS_PROFILE_PATH, false, user.id);
    const url = this.google.authorizationUrl({
      state: state.state,
      nonce: state.nonce,
      challenge: pkceChallenge(state.verifier),
    });
    return { url, cookie: encodeOAuthState(state) };
  }

  /**
   * Disconnects Google. Refused for an account without a password, which could no longer
   * sign in.
   */
  async unlink(userId: string): Promise<ActiveUser> {
    const user = await this.users.findActive(userId);
    if (!user) throw new AppError('UNAUTHENTICATED');
    if (!user.hasPassword) {
      throw new AppError('VALIDATION_ERROR', {
        message: 'Set a password before you disconnect Google.',
      });
    }
    await this.prisma.oauthAccount.deleteMany({ where: { userId: user.id, provider: 'google' } });
    return { ...user, googleEmail: null };
  }

  /**
   * Finishes what Google sent back: a sign-in, or a link started from Settings. `state` is the
   * decoded `gr_oauth` cookie; `refreshCookie` is this browser's `gr_refresh`, used by links only.
   */
  async callback(
    query: GoogleCallbackQuery,
    state: OAuthState | null,
    client: ClientInfo,
    refreshCookie?: string,
  ): Promise<CallbackOutcome> {
    if (!state) throw new GoogleSignInError('state_cookie_missing');
    if (query.error) throw new GoogleSignInError('google_returned_error');
    if (!query.code || !query.state) throw new GoogleSignInError('callback_incomplete');
    if (!sameSecret(query.state, state.state)) throw new GoogleSignInError('state_mismatch');

    const idToken = await this.google.exchangeCode(query.code, state.verifier);
    const identity = await this.google.verifyIdToken(idToken, state.nonce);

    try {
      if (state.linkUserId) {
        await this.link(state.linkUserId, identity, refreshCookie);
        return { kind: 'linked' };
      }
      const { session, endedSessionsOf } = await this.prisma.transaction(async (tx) => {
        const { userId, sessionsEnded } = await this.applyLink(tx, identity);
        const refreshToken = await this.refreshTokens.issue(
          tx,
          userId,
          { persistent: state.keep },
          client,
        );
        await this.auth.recordSignIn(tx, userId, 'google', client);
        return {
          session: await this.auth.sessionFor(tx, userId, refreshToken),
          endedSessionsOf: sessionsEnded ? userId : null,
        };
      });
      if (endedSessionsOf !== null) this.hub.disconnectTeacher(endedSessionsOf);
      // Checked again: the cookie is the browser's to change.
      return { kind: 'signedIn', session, next: safeNextPath(state.next) };
    } catch (error) {
      // Two sign-ins creating or linking the same account at once.
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        throw new GoogleSignInError('concurrent_link', { cause: error });
      }
      throw error;
    }
  }

  /**
   * Links Google to the teacher who started from Settings. This browser must still be signed in
   * as them: the `gr_oauth` cookie alone could be forged to name someone else.
   */
  private async link(userId: string, identity: GoogleIdentity, refreshCookie?: string) {
    if ((await this.refreshTokens.ownerOf(refreshCookie)) !== userId) {
      throw new GoogleSignInError('link_session_mismatch');
    }
    const providerKey = { provider: 'google', providerUserId: identity.sub } as const;
    await this.prisma.transaction(async (tx) => {
      const user = await tx.user.findFirst({
        where: { id: userId, deletedAt: null, emailVerifiedAt: { not: null } },
        select: {
          id: true,
          oauthAccounts: { where: { provider: 'google' }, select: { providerUserId: true } },
        },
      });
      if (!user) throw new GoogleSignInError('link_account_gone');
      const owner = await tx.oauthAccount.findUnique({
        where: { provider_providerUserId: providerKey },
        select: { userId: true },
      });
      if (owner && owner.userId !== user.id) throw new GoogleSignInError(GOOGLE_ACCOUNT_TAKEN);
      if (owner) {
        // Linked already, from another tab: keep its address current.
        await tx.oauthAccount.update({
          where: { provider_providerUserId: providerKey },
          data: { email: identity.email },
        });
        return;
      }
      if (user.oauthAccounts.length > 0) throw new GoogleSignInError('link_already_linked');
      await tx.oauthAccount.create({
        data: { ...providerKey, userId: user.id, email: identity.email },
      });
    });
  }

  /**
   * Applies the linking rules (google.linking.ts); returns the account to sign in, and whether
   * its earlier sessions were ended.
   */
  private async applyLink(
    tx: Tx,
    identity: GoogleIdentity,
  ): Promise<{ userId: string; sessionsEnded: boolean }> {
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
        return { userId: decision.userId, sessionsEnded: false };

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
              passwordChangedAt: null,
              sessionVersion: { increment: 1 },
            }),
          },
        });
        if (decision.resetPassword) {
          await this.refreshTokens.revokeAll(tx, decision.userId);
          await tx.emailCode.deleteMany({ where: { userId: decision.userId } });
        }
        return { userId: decision.userId, sessionsEnded: decision.resetPassword };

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
        return { userId: id, sessionsEnded: false };
      }
    }
  }
}
