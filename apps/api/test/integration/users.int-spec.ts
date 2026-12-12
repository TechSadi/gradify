import { userSchema } from '@gradify/shared';
import { TokensService } from '../../src/modules/auth/tokens';
import { createTestApp, type TestApp } from '../support/app';
import { createTestDatabase, type TestDatabase } from '../support/database';
import { createTeacher } from '../support/factories';

describe('GET /api/users/me', () => {
  let db: TestDatabase;
  let t: TestApp;
  let tokens: TokensService;

  beforeAll(async () => {
    db = await createTestDatabase();
    t = await createTestApp(db);
    tokens = t.app.get(TokensService);
  });
  afterAll(async () => {
    await t.close();
    await db.close();
  });

  const me = (token?: string) => {
    const req = t.http().get('/api/users/me');
    return token === undefined ? req : req.set('Authorization', `Bearer ${token}`);
  };

  it('needs a signed-in teacher', async () => {
    const res = await me().expect(401);

    expect(res.body.error.code).toBe('UNAUTHENTICATED');
  });

  it('returns exactly the shared user fields', async () => {
    const user = await createTeacher(db.prisma, {
      name: 'Dr. Aminata Ndiaye',
      displayTitle: 'Lecturer',
      passwordHash: '$argon2id$v=19$m=19456,t=2,p=1$c2FsdHNhbHQ$aGFzaGhhc2g',
      emailVerifiedAt: new Date(),
      theme: 'dark',
    });

    const res = await me(tokens.signAccess(user)).expect(200);

    expect(userSchema.parse(res.body)).toEqual(res.body);
    expect(res.body).toEqual({
      id: user.id,
      email: user.email,
      emailVerified: true,
      name: 'Dr. Aminata Ndiaye',
      displayTitle: 'Lecturer',
      school: null,
      avatarUrl: null,
      plan: 'free',
      theme: 'dark',
      notifyResultsReady: true,
      notifyImportFinished: true,
      notifyUsage80: true,
      hasPassword: true,
      googleLinked: false,
    });
    expect(JSON.stringify(res.body)).not.toContain('argon2id');
    expect(res.headers['cache-control']).toBe('no-store');
  });

  it('reports a Google-only account', async () => {
    const user = await createTeacher(db.prisma, { emailVerifiedAt: new Date() });
    await db.prisma.oauthAccount.create({
      data: {
        userId: user.id,
        provider: 'google',
        providerUserId: `google-${user.id}`,
        email: user.email,
      },
    });

    const res = await me(tokens.signAccess(user)).expect(200);

    expect(res.body).toMatchObject({ hasPassword: false, googleLinked: true });
  });
});
