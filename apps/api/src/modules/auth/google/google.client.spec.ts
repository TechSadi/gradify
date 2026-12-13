import { createLocalJWKSet, exportJWK, generateKeyPair, type JWTPayload, SignJWT } from 'jose';
import { GoogleClient, GoogleSignInError } from './google.client';

const CLIENT_ID = 'test-client.apps.googleusercontent.com';
const NONCE = 'n'.repeat(43);
const ENV = {
  APP_URL: 'http://localhost:3000',
  GOOGLE_CLIENT_ID: CLIENT_ID,
  GOOGLE_CLIENT_SECRET: 'test-secret',
};

describe('GoogleClient', () => {
  let privateKey: Awaited<ReturnType<typeof generateKeyPair>>['privateKey'];
  let client: GoogleClient;

  beforeAll(async () => {
    const pair = await generateKeyPair('RS256');
    privateKey = pair.privateKey;
    const jwk = { ...(await exportJWK(pair.publicKey)), kid: 'k1', alg: 'RS256', use: 'sig' };
    client = new GoogleClient(ENV, createLocalJWKSet({ keys: [jwk] }));
  });

  /** Google's claims, with overrides; an override of undefined leaves the claim out. */
  const claims = (overrides: Record<string, unknown> = {}): JWTPayload =>
    Object.fromEntries(
      Object.entries({
        iss: 'https://accounts.google.com',
        aud: CLIENT_ID,
        sub: '1234567890',
        email: 'Awa.Diop@Example.edu',
        email_verified: true,
        name: 'Awa Diop',
        nonce: NONCE,
        ...overrides,
      }).filter(([, value]) => value !== undefined),
    );

  const sign = (payload: JWTPayload = claims(), expiresIn: string | number = '1h') =>
    new SignJWT(payload)
      .setProtectedHeader({ alg: 'RS256', kid: 'k1' })
      .setIssuedAt()
      .setExpirationTime(expiresIn)
      .sign(privateKey);

  const refused = (token: Promise<string> | string, nonce = NONCE) =>
    expect(Promise.resolve(token).then((t) => client.verifyIdToken(t, nonce))).rejects.toThrow(
      GoogleSignInError,
    );

  describe('authorizationUrl', () => {
    it('asks Google for a code with PKCE, state and nonce', () => {
      const url = new URL(
        client.authorizationUrl({ state: 's'.repeat(43), nonce: NONCE, challenge: 'c'.repeat(43) }),
      );
      expect(url.origin + url.pathname).toBe('https://accounts.google.com/o/oauth2/v2/auth');
      expect(Object.fromEntries(url.searchParams)).toEqual({
        client_id: CLIENT_ID,
        redirect_uri: 'http://localhost:3000/api/auth/google/callback',
        response_type: 'code',
        scope: 'openid email profile',
        state: 's'.repeat(43),
        nonce: NONCE,
        code_challenge: 'c'.repeat(43),
        code_challenge_method: 'S256',
        prompt: 'select_account',
      });
    });

    it('is configured only when both Google variables are set', () => {
      expect(client.configured).toBe(true);
      expect(
        new GoogleClient({ ...ENV, GOOGLE_CLIENT_ID: undefined }, () => null as never),
      ).toEqual(expect.objectContaining({ configured: false }));
    });
  });

  describe('verifyIdToken', () => {
    it('returns the Google account, with the email in lower case', async () => {
      await expect(client.verifyIdToken(await sign(), NONCE)).resolves.toEqual({
        sub: '1234567890',
        email: 'awa.diop@example.edu',
        name: 'Awa Diop',
      });
    });

    it('accepts the issuer without https:// and a token without a name', async () => {
      const token = await sign(claims({ iss: 'accounts.google.com', name: undefined }));
      await expect(client.verifyIdToken(token, NONCE)).resolves.toEqual(
        expect.objectContaining({ name: null }),
      );
    });

    it('refuses a token meant for another app', () => refused(sign(claims({ aud: 'other' }))));
    it('refuses a token from another issuer', () =>
      refused(sign(claims({ iss: 'https://evil.example' }))));
    it('refuses an expired token', () =>
      refused(sign(claims(), Math.floor(Date.now() / 1000) - 120)));
    it('refuses an unverified email', () => refused(sign(claims({ email_verified: false }))));
    it('refuses a token without email_verified', () =>
      refused(sign(claims({ email_verified: undefined }))));
    it('refuses a token without an email', () => refused(sign(claims({ email: undefined }))));
    it('refuses a token without a subject', () => refused(sign(claims({ sub: undefined }))));
    it('refuses a token for another sign-in (nonce)', () => refused(sign(), 'x'.repeat(43)));
    it('refuses a token without a nonce', () => refused(sign(claims({ nonce: undefined }))));
    it('refuses garbage', () => refused('not.a.token'));

    it('refuses a token signed with a shared secret (HS256)', async () => {
      const token = await new SignJWT(claims())
        .setProtectedHeader({ alg: 'HS256', kid: 'k1' })
        .setExpirationTime('1h')
        .sign(new TextEncoder().encode('s'.repeat(32)));
      await refused(token);
    });

    it('refuses an unsigned token (alg none)', async () => {
      const part = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url');
      const exp = Math.floor(Date.now() / 1000) + 3600;
      await refused(`${part({ alg: 'none', kid: 'k1' })}.${part({ ...claims(), exp })}.`);
    });
  });

  describe('exchangeCode', () => {
    const fetchMock = jest.fn<Promise<Response>, Parameters<typeof fetch>>();
    beforeEach(() => {
      fetchMock.mockReset();
      jest.spyOn(globalThis, 'fetch').mockImplementation(fetchMock);
    });
    afterEach(() => jest.restoreAllMocks());

    it('sends the code and the PKCE verifier and returns the ID token', async () => {
      fetchMock.mockResolvedValue(Response.json({ id_token: 'the.id.token', access_token: 'a' }));
      await expect(client.exchangeCode('the-code', 'v'.repeat(43))).resolves.toBe('the.id.token');

      const [url, init] = fetchMock.mock.calls[0] ?? [];
      expect(url).toBe('https://oauth2.googleapis.com/token');
      expect(init?.method).toBe('POST');
      expect(Object.fromEntries(new URLSearchParams(String(init?.body)))).toEqual({
        grant_type: 'authorization_code',
        code: 'the-code',
        code_verifier: 'v'.repeat(43),
        client_id: CLIENT_ID,
        client_secret: 'test-secret',
        redirect_uri: 'http://localhost:3000/api/auth/google/callback',
      });
      expect(init?.signal).toBeInstanceOf(AbortSignal);
    });

    it('fails when Google refuses the code', async () => {
      fetchMock.mockResolvedValue(Response.json({ error: 'invalid_grant' }, { status: 400 }));
      await expect(client.exchangeCode('bad', 'v'.repeat(43))).rejects.toThrow(GoogleSignInError);
    });

    it('fails when the answer has no ID token', async () => {
      fetchMock.mockResolvedValue(Response.json({ access_token: 'a' }));
      await expect(client.exchangeCode('code', 'v'.repeat(43))).rejects.toThrow(GoogleSignInError);
    });

    it('fails when Google cannot be reached', async () => {
      fetchMock.mockRejectedValue(new TypeError('fetch failed'));
      await expect(client.exchangeCode('code', 'v'.repeat(43))).rejects.toThrow(GoogleSignInError);
    });
  });
});
