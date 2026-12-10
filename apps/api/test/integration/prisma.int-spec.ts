import { PrismaService } from '../../src/prisma/prisma.service';
import { createTestDatabase, type TestDatabase } from '../support/database';
import { createTeacher } from '../support/factories';

describe('PrismaService', () => {
  let db: TestDatabase;
  beforeAll(async () => {
    db = await createTestDatabase();
  });
  afterAll(() => db.close());

  it('pings the database', async () => {
    expect(await db.prisma.ping()).toBe(true);
  });

  it('reports a database that does not answer instead of throwing', async () => {
    // Nothing listens on port 1.
    const offline = new PrismaService({ DATABASE_URL: 'postgresql://x:x@127.0.0.1:1/x' });
    jest.spyOn(offline['logger'], 'warn').mockImplementation();

    expect(await offline.ping()).toBe(false);
    await offline.$disconnect();
  });

  it('commits a transaction and returns its result', async () => {
    const { id } = await db.prisma.transaction((tx) => createTeacher(tx));
    expect(await db.prisma.user.count({ where: { id } })).toBe(1);
  });

  it('rolls everything back when a transaction throws', async () => {
    const email = 'rollback@example.com';

    await expect(
      db.prisma.transaction(async (tx) => {
        await createTeacher(tx, { email });
        throw new Error('changed my mind');
      }),
    ).rejects.toThrow('changed my mind');
    expect(await db.prisma.user.count({ where: { email } })).toBe(0);
  });
});
