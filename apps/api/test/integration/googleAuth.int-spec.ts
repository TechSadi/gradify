import { randomUUID } from 'node:crypto';
import { GOOGLE_START_RATE_LIMIT } from '@gradify/shared';
import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT } from 'jose';
import {
  GOOGLE_JWKS,
  GoogleClient,
  GoogleSignInError,
} from '../../src/modules/auth/google/google.client';
import { encodeOAuthState, newOAuthState } from '../../src/modules/auth/google/oauthState';
import { PasswordService } from '../../src/modules/auth/password';
import { TokensService } from '../../src/modules/auth/tokens';
import { cookiesOf, createTestApp, isCleared, type TestApp } from '../support/app';
import { createTestDatabase, type TestDatabase } from '../support/database';
import { createTeacher } from '../support/factories';

// Google is mocked at its two edges: the token endpoint (exchangeCode) and its signing keys
// (GOOGLE_JWKS). Everything between, ID token checks included, is the real code.

const CLIENT_ID = 'test-client.apps.googleusercontent.com';
const FAILURE = '/signin?error=google';
const THIRTY_DAYS_SEC = 30 * 24 * 3600;
const PASSWORD = 'violet tractor 42 umbrella';

type Agent = ReturnType<TestApp['http']>;

describe('Sign in with Google', () => {
  let db: TestDatabase;
  let t: TestApp;
  let exchangeCode: jest.SpyInstance<Promise<string>, [string, string]>;
  let sign: (claims: Record<string, unknown>) => Promise<string>;

  beforeAll(async () => {
    const { privateKey, publicKey } = await generateKeyPair('RS256');
    const jwk = { ...(await exportJWK(publicKey)), kid: 'test', alg: 'RS256' };
    sign = (claims) =>
      new SignJWT(claims)
        .setProtectedHeader({ alg: 'RS256', kid: 'test' })
        .setIssuedAt()
        .setExpirationTime('1h')
        .sign(privateKey);

    db = await createTestDatabase();
    t = await createTestApp(db, {
      env: { GOOGLE_CLIENT_ID: CLIENT_ID, GOOGLE_CLIENT_SECRET: 'test-secret' },
      overrides: [{ provide: GOOGLE_JWKS, useValue: createLocalJWKSet({ keys: [jwk] }) }],
    });
    exchangeCode = jest.spyOn(t.app.get(GoogleClient), 'exchangeCode');
  });
  afterEach(() => exchangeCode.mockReset());
  afterAll(async () => {
    await t.close();
    await db.close();
  });

  const email = () => `teacher-${randomUUID()}@example.edu`;

  /** Starts a sign-in as a browser would: the agent keeps the gr_oauth cookie. */
  async function start(query = '', agent: Agent = t.http()) {
    const res = await agent.get(`/api/auth/google/start${query}`).expect(302);
    const location = new URL(String(res.headers['location']));
    return { agent, res, location, params: Object.fromEntries(location.searchParams) };
  }

  /**
   * A whole sign-in: start, Google answers with an ID token for `claims`, then the callback.
   * `claims` override Google's defaults; undefined leaves a claim out.
   */
  async function googleSignIn(
    claims: Record<string, unknown> = {},
    { query = '', agent }: { query?: string; agent?: Agent } = {},
  ) {
    const flow = await start(query, agent);
    const payload = Object.fromEntries(
      Object.entries({
        iss: 'https://accounts.google.com',
        aud: CLIENT_ID,
        sub: `sub-${randomUUID()}`,
        email: email(),
        email_verified: true,
        name: 'Awa Diop',
        nonce: flow.params['nonce'],
        ...claims,
      }).filter(([, value]) => value !== undefined),
    );
    exchangeCode.mockResolvedValueOnce(await sign(payload));
    const res = await flow.agent
      .get('/api/auth/google/callback')
      .query({ code: 'the-code', state: flow.params['state'], scope: 'openid email profile' });
    return { ...flow, res, payload };
  }

  const expectFailure = (res: { status: number; headers: Record<string, unknown> }) => {
    expect(res.status).toBe(302);
    expect(res.headers['location']).toBe(FAILURE);
    const cookies = cookiesOf(res);
    expect(isCleared(cookies['gr_oauth'])).toBe(true);
    expect(cookies['gr_refresh']).toBeUndefined();
    expect(cookies['gr_si']).toBeUndefined();
  };

  const userByEmail = (address: string) =>
    db.prisma.user.findUnique({
      where: { email: address },
      omit: { passwordHash: false },
      include: { oauthAccounts: true },
    });

  describe('GET /api/auth/google/start', () => {
    it('sends the browser to Google with PKCE, state and nonce in a short-lived cookie', async () => {
      const { res, location, params } = await start('?next=%2Fexams');

      expect(location.origin + location.pathname).toBe(
        'https://accounts.google.com/o/oauth2/v2/auth',
      );
      expect(params).toMatchObject({
        client_id: CLIENT_ID,
        redirect_uri: 'http://localhost:3000/api/auth/google/callback',
        response_type: 'code',
        scope: 'openid email profile',
        code_challenge_method: 'S256',
        state: expect.stringMatching(/^[A-Za-z0-9_-]{43}$/),
        nonce: expect.stringMatching(/^[A-Za-z0-9_-]{43}$/),
        code_challenge: expect.stringMatching(/^[A-Za-z0-9_-]{43}$/),
      });
      expect(res.headers['cache-control']).toBe('no-store');

      const cookie = cookiesOf(res)['gr_oauth'];
      expect(cookie?.attributes).toMatchObject({
        httponly: true,
        samesite: 'Lax',
        path: '/api/auth/google',
        'max-age': '600',
      });
      // The verifier stays in the cookie; only its hash goes to Google.
      const stored = JSON.parse(Buffer.from(cookie!.value, 'base64url').toString()) as Record<
        string,
        unknown
      >;
      expect(stored).toMatchObject({ state: params['state'], next: '/exams', keep: false });
      expect(String(res.headers['location'])).not.toContain(String(stored['verifier']));
    });

    it.each([
      ['another site', '?next=%2F%2Fevil.example'],
      ['an absolute URL', '?next=https%3A%2F%2Fevil.example'],
      ['no next at all', ''],
    ])('lands on the dashboard for %s', async (_label, query) => {
      const { res } = await googleSignIn({}, { query });
      expect(res.headers['location']).toBe('/dashboard');
    });

    it('refuses a malformed start without leaving for Google', async () => {
      const res = await t.http().get('/api/auth/google/start?keep=yes').expect(302);
      expect(res.headers['location']).toBe(FAILURE);
      expect(cookiesOf(res)['gr_oauth']).toBeUndefined();
    });

    it('sends a browser over the limit back to sign-in, not to a JSON error', async () => {
      const agent = t.http();
      for (let i = 0; i < GOOGLE_START_RATE_LIMIT.max; i++) {
        await agent.get('/api/auth/google/start').expect(302);
      }

      const res = await agent.get('/api/auth/google/start').expect(302);

      expect(res.headers['location']).toBe(FAILURE);
      expect(res.headers['cache-control']).toBe('no-store');
      expect(cookiesOf(res)['gr_oauth']).toBeUndefined();
      // Another address is not affected.
      await start();
    });

    it('fails cleanly when Google is not configured', async () => {
      const bare = await createTestApp(db);
      try {
        const res = await bare.http().get('/api/auth/google/start').expect(302);
        expect(res.headers['location']).toBe(FAILURE);
        expect(cookiesOf(res)['gr_oauth']).toBeUndefined();
      } finally {
        await bare.close();
      }
    });
  });

  describe('GET /api/auth/google/callback', () => {
    it('creates a verified teacher, signs them in and returns to next', async () => {
      const { res, agent, payload } = await googleSignIn(
        {},
        { query: '?next=%2Fexams%3Ftab%3Dpast' },
      );

      expect(res.status).toBe(302);
      expect(res.headers['location']).toBe('/exams?tab=past');
      expect(exchangeCode).toHaveBeenCalledWith('the-code', expect.stringMatching(/^.{43}$/));

      const cookies = cookiesOf(res);
      expect(isCleared(cookies['gr_oauth'])).toBe(true);
      expect(cookies['gr_refresh']?.attributes).toMatchObject({
        httponly: true,
        path: '/api/auth',
      });
      // No "Keep me signed in": a browser-session cookie.
      expect(cookies['gr_refresh']?.attributes['max-age']).toBeUndefined();
      expect(cookies['gr_si']?.value).toBe('1');

      const user = await userByEmail(String(payload['email']));
      expect(user).toMatchObject({ name: 'Awa Diop', passwordHash: null });
      expect(user?.emailVerifiedAt).toBeInstanceOf(Date);
      expect(user?.lastLoginAt).toBeInstanceOf(Date);
      expect(user?.oauthAccounts).toEqual([
        expect.objectContaining({ provider: 'google', providerUserId: payload['sub'] }),
      ]);

      // The page then loads its session from the refresh cookie.
      const refreshed = await agent.post('/api/auth/refresh').expect(200);
      expect(refreshed.body.user).toMatchObject({
        email: payload['email'],
        emailVerified: true,
        hasPassword: false,
        googleLinked: true,
      });
    });

    it('keeps the teacher signed in for 30 days when they asked to', async () => {
      const { res } = await googleSignIn({}, { query: '?keep=1' });
      expect(cookiesOf(res)['gr_refresh']?.attributes['max-age']).toBe(String(THIRTY_DAYS_SEC));
      expect(cookiesOf(res)['gr_si']?.attributes['max-age']).toBe(String(THIRTY_DAYS_SEC));
    });

    it('signs a returning teacher in to the same account, even after an email change', async () => {
      const sub = `sub-${randomUUID()}`;
      const first = await googleSignIn({ sub });
      const firstUser = await userByEmail(String(first.payload['email']));

      const changed = email();
      const again = await googleSignIn({ sub, email: changed });
      expect(again.res.headers['location']).toBe('/dashboard');
      const account = await db.prisma.oauthAccount.findMany({ where: { providerUserId: sub } });
      expect(account).toEqual([expect.objectContaining({ userId: firstUser?.id, email: changed })]);
      expect(await db.prisma.user.count({ where: { email: changed } })).toBe(0);
    });

    it('links a verified account with the same email and keeps its password', async () => {
      const address = email();
      const teacher = await createTeacher(db.prisma, {
        email: address,
        emailVerifiedAt: new Date('2026-01-01'),
        passwordHash: 'argon2-hash',
        sessionVersion: 3,
      });

      const { res } = await googleSignIn({ email: address.toUpperCase() });
      expect(res.headers['location']).toBe('/dashboard');

      const user = await userByEmail(address);
      expect(user).toMatchObject({
        id: teacher.id,
        passwordHash: 'argon2-hash',
        sessionVersion: 3,
        emailVerifiedAt: new Date('2026-01-01'),
      });
      expect(user?.oauthAccounts).toHaveLength(1);
    });

    it('takes over an unverified account: verified, password gone, old sessions ended', async () => {
      const address = email();
      const squatter = t.http();
      await squatter
        .post('/api/auth/signup')
        .send({ name: 'Someone Else', email: address, password: PASSWORD, acceptTerms: true })
        .expect(201);
      const before = await userByEmail(address);
      expect(before?.emailVerifiedAt).toBeNull();

      const { res } = await googleSignIn({ email: address });
      expect(res.headers['location']).toBe('/dashboard');

      const after = await userByEmail(address);
      expect(after).toMatchObject({ id: before?.id, passwordHash: null, passwordChangedAt: null });
      expect(after?.emailVerifiedAt).toBeInstanceOf(Date);
      expect(after?.sessionVersion).toBe((before?.sessionVersion ?? 0) + 1);
      expect(after?.oauthAccounts).toHaveLength(1);
      expect(await db.prisma.emailCode.count({ where: { userId: after!.id } })).toBe(0);

      // The squatter's session and password no longer work.
      await squatter.post('/api/auth/refresh').expect(401);
      await t
        .http()
        .post('/api/auth/signin')
        .send({ email: address, password: PASSWORD, keepSignedIn: false })
        .expect(401);
    });

    it('refuses an account with the same email linked to another Google account', async () => {
      const address = email();
      await googleSignIn({ email: address });
      const { res } = await googleSignIn({ email: address });
      expectFailure(res);
    });

    it('refuses a deleted account', async () => {
      const address = email();
      await createTeacher(db.prisma, { email: address, deletedAt: new Date() });
      expectFailure((await googleSignIn({ email: address })).res);
    });

    it.each([
      ['an unverified Google email', { email_verified: false }],
      ['a token for another app', { aud: 'another-client' }],
      ['a token from another issuer', { iss: 'https://evil.example' }],
      ['a token for another sign-in', { nonce: 'x'.repeat(43) }],
    ])('refuses %s', async (_label, claims) => {
      expectFailure((await googleSignIn(claims)).res);
    });

    it('refuses a state that does not match the cookie, and logs only the reason', async () => {
      const { agent } = await start();
      const res = await agent
        .get('/api/auth/google/callback')
        .query({ code: 'secret-code-123', state: 's'.repeat(43) });
      expectFailure(res);
      expect(exchangeCode).not.toHaveBeenCalled();

      const line = t.logs().find((entry) => entry['reason'] === 'state_mismatch');
      expect(line).toMatchObject({ msg: 'Google sign-in failed' });
      expect(JSON.stringify(t.logs())).not.toContain('secret-code-123');
    });

    it('refuses a callback without the cookie (another browser)', async () => {
      const { params } = await start();
      const res = await t
        .http()
        .get('/api/auth/google/callback')
        .query({ code: 'the-code', state: params['state'] });
      expectFailure(res);
      expect(exchangeCode).not.toHaveBeenCalled();
    });

    it('works only once: the cookie is cleared after the first callback', async () => {
      const { agent, params } = await googleSignIn();
      const replay = await agent
        .get('/api/auth/google/callback')
        .query({ code: 'the-code', state: params['state'] });
      expectFailure(replay);
    });

    it('returns to sign-in when the teacher cancels on Google', async () => {
      const { agent } = await start();
      expectFailure(await agent.get('/api/auth/google/callback?error=access_denied'));
    });

    it('returns to sign-in when Google refuses the code', async () => {
      const { agent, params } = await start();
      exchangeCode.mockRejectedValueOnce(new GoogleSignInError('token_endpoint_400'));
      const res = await agent
        .get('/api/auth/google/callback')
        .query({ code: 'the-code', state: params['state'] });
      expectFailure(res);
    });

    it('returns to sign-in for a malformed callback', async () => {
      const { agent } = await start();
      expectFailure(await agent.get('/api/auth/google/callback?code=a&code=b&state=x'));
    });
  });
  describe('Linking from Settings', () => {
    const LINKED = '/settings?tab=profile&google=linked';
    const TAKEN = '/settings?tab=profile&google=taken';
    const FAILED = '/settings?tab=profile&google=error';
    let passwordHash: string;

    beforeAll(async () => {
      passwordHash = await new PasswordService().hash(PASSWORD);
    });

    /** A verified teacher signed in on `agent`, which keeps the refresh cookie. */
    async function signedIn({ password = true } = {}) {
      const user = await createTeacher(db.prisma, {
        email: email(),
        emailVerifiedAt: new Date(),
        passwordHash: password ? passwordHash : null,
      });
      const agent = t.http();
      let accessToken: string;
      if (password) {
        const res = await agent
          .post('/api/auth/signin')
          .send({ email: user.email, password: PASSWORD, keepSignedIn: false })
          .expect(200);
        accessToken = res.body.accessToken as string;
      } else {
        accessToken = t.app.get(TokensService).signAccess(user);
      }
      return { user, agent, accessToken };
    }

    const startLink = async (agent: Agent, accessToken: string) => {
      const res = await agent
        .post('/api/auth/google/link')
        .set('Authorization', `Bearer ${accessToken}`)
        .expect(200);
      const location = new URL(String(res.body.url));
      return { res, params: Object.fromEntries(location.searchParams) };
    };

    async function finishLink(
      agent: Agent,
      params: Record<string, string>,
      claims: Record<string, unknown> = {},
    ) {
      const payload = {
        iss: 'https://accounts.google.com',
        aud: CLIENT_ID,
        sub: `sub-${randomUUID()}`,
        email: email(),
        email_verified: true,
        name: 'Awa Diop',
        nonce: params['nonce'],
        ...claims,
      };
      exchangeCode.mockResolvedValueOnce(await sign(payload));
      const res = await agent
        .get('/api/auth/google/callback')
        .query({ code: 'the-code', state: params['state'] });
      return { res, payload };
    }

    const linksOf = (userId: string) => db.prisma.oauthAccount.findMany({ where: { userId } });

    it('links a Google account with another address and keeps the session', async () => {
      const { user, agent, accessToken } = await signedIn();
      const { res: started, params } = await startLink(agent, accessToken);

      expect(started.body).toEqual({
        url: expect.stringMatching(/^https:\/\/accounts\.google\.com\//),
      });
      expect(started.headers['cache-control']).toBe('no-store');
      expect(cookiesOf(started)['gr_oauth']?.attributes).toMatchObject({
        httponly: true,
        path: '/api/auth/google',
      });

      const { res, payload } = await finishLink(agent, params);

      expect(res.status).toBe(302);
      expect(res.headers['location']).toBe(LINKED);
      const cookies = cookiesOf(res);
      expect(isCleared(cookies['gr_oauth'])).toBe(true);
      // The browser keeps the session it had.
      expect(cookies['gr_refresh']).toBeUndefined();
      expect(await linksOf(user.id)).toEqual([
        expect.objectContaining({ providerUserId: payload.sub, email: payload.email }),
      ]);
      const refreshed = await agent.post('/api/auth/refresh').expect(200);
      expect(refreshed.body.user).toMatchObject({
        email: user.email,
        googleLinked: true,
        googleEmail: payload.email,
      });
      // No other account was made for the Google address.
      expect(await db.prisma.user.count({ where: { email: payload.email } })).toBe(0);
    });

    it('needs a signed-in, verified teacher', async () => {
      await t.http().post('/api/auth/google/link').expect(401);
      const unverified = await createTeacher(db.prisma, { email: email() });
      await t
        .http()
        .post('/api/auth/google/link')
        .set('Authorization', `Bearer ${t.app.get(TokensService).signAccess(unverified)}`)
        .expect(403);
    });

    it('says so when Google is not configured, without reporting a server error', async () => {
      const bare = await createTestApp(db);
      try {
        const user = await createTeacher(db.prisma, {
          email: email(),
          emailVerifiedAt: new Date(),
        });
        const res = await bare
          .http()
          .post('/api/auth/google/link')
          .set('Authorization', `Bearer ${bare.app.get(TokensService).signAccess(user)}`)
          .expect(400);
        expect(res.body.error).toEqual({
          code: 'VALIDATION_ERROR',
          message: 'Google sign-in isn’t available.',
        });
      } finally {
        await bare.close();
      }
    });

    it('allows 20 link starts a minute from one IP address', async () => {
      const { agent, accessToken } = await signedIn();
      for (let i = 0; i < GOOGLE_START_RATE_LIMIT.max; i++) {
        await startLink(agent, accessToken);
      }

      const res = await agent
        .post('/api/auth/google/link')
        .set('Authorization', `Bearer ${accessToken}`)
        .expect(429);

      expect(res.body.error.code).toBe('RATE_LIMITED');
      expect(Number(res.headers['retry-after'])).toBeGreaterThan(0);
      expect(cookiesOf(res)['gr_oauth']).toBeUndefined();
    });

    it('refuses to start when a Google account is already linked', async () => {
      const { user, agent, accessToken } = await signedIn();
      await db.prisma.oauthAccount.create({
        data: {
          userId: user.id,
          provider: 'google',
          providerUserId: `sub-${randomUUID()}`,
          email: user.email,
        },
      });

      const res = await agent
        .post('/api/auth/google/link')
        .set('Authorization', `Bearer ${accessToken}`)
        .expect(400);

      expect(res.body.error.code).toBe('VALIDATION_ERROR');
    });

    it('refuses a Google account that belongs to another teacher', async () => {
      const other = await googleSignIn();
      const { user, agent, accessToken } = await signedIn();
      const { params } = await startLink(agent, accessToken);

      const { res } = await finishLink(agent, params, { sub: other.payload['sub'] });

      expect(res.headers['location']).toBe(TAKEN);
      expect(await linksOf(user.id)).toEqual([]);
    });

    it('refuses when this browser signed out in between', async () => {
      const { user, agent, accessToken } = await signedIn();
      const { params } = await startLink(agent, accessToken);
      await agent.post('/api/auth/signout').expect(204);

      const { res } = await finishLink(agent, params);

      expect(res.headers['location']).toBe(FAILED);
      expect(await linksOf(user.id)).toEqual([]);
    });

    it('refuses a forged cookie that names another teacher', async () => {
      const victim = await createTeacher(db.prisma, {
        email: email(),
        emailVerifiedAt: new Date(),
      });
      const attacker = await signedIn();
      const raw = cookiesOf(await attacker.agent.post('/api/auth/refresh').expect(200))[
        'gr_refresh'
      ]!.value;
      const forged = { ...newOAuthState('/settings?tab=profile', false), linkUserId: victim.id };

      const payload = {
        iss: 'https://accounts.google.com',
        aud: CLIENT_ID,
        sub: `sub-${randomUUID()}`,
        email: email(),
        email_verified: true,
        nonce: forged.nonce,
      };
      exchangeCode.mockResolvedValueOnce(await sign(payload));
      const res = await t
        .http()
        .get('/api/auth/google/callback')
        .set('Cookie', `gr_oauth=${encodeOAuthState(forged)}; gr_refresh=${raw}`)
        .query({ code: 'the-code', state: forged.state });

      expect(res.headers['location']).toBe(FAILED);
      expect(await linksOf(victim.id)).toEqual([]);
      expect(await linksOf(attacker.user.id)).toEqual([]);
    });

    describe('DELETE /api/auth/google/link', () => {
      it('disconnects Google from an account with a password', async () => {
        const { user, agent, accessToken } = await signedIn();
        const { params } = await startLink(agent, accessToken);
        await finishLink(agent, params);

        const res = await agent
          .delete('/api/auth/google/link')
          .set('Authorization', `Bearer ${accessToken}`)
          .expect(200);

        expect(res.body).toMatchObject({
          googleLinked: false,
          googleEmail: null,
          hasPassword: true,
        });
        expect(await linksOf(user.id)).toEqual([]);
      });

      it('refuses an account without a password: it could no longer sign in', async () => {
        const { user, agent, accessToken } = await signedIn({ password: false });
        await db.prisma.oauthAccount.create({
          data: {
            userId: user.id,
            provider: 'google',
            providerUserId: `sub-${randomUUID()}`,
            email: user.email,
          },
        });

        const res = await agent
          .delete('/api/auth/google/link')
          .set('Authorization', `Bearer ${accessToken}`)
          .expect(400);

        expect(res.body.error.code).toBe('VALIDATION_ERROR');
        expect(await linksOf(user.id)).toHaveLength(1);
      });
    });
  });
});
