import { userSchema } from '@gradify/shared';
import { toUserDTO, type UserRow } from './users.serializer';

const row: UserRow = {
  id: '0193b3c4-5d6e-7f80-8a9b-0c1d2e3f4a5b',
  email: 'a.ndiaye@example.edu',
  emailVerifiedAt: new Date('2026-12-01T10:00:00Z'),
  name: 'Dr. Aminata Ndiaye',
  displayTitle: 'Lecturer',
  school: null,
  avatarKey: null,
  plan: 'free',
  theme: 'system',
  notifyResultsReady: true,
  notifyImportFinished: false,
  notifyUsage80: true,
  hasPassword: true,
  googleLinked: false,
};

describe('toUserDTO', () => {
  it('returns exactly the fields of the shared user schema', () => {
    const dto = toUserDTO(row);

    expect(userSchema.parse(dto)).toEqual(dto);
    expect(dto).toEqual({
      id: row.id,
      email: row.email,
      emailVerified: true,
      name: 'Dr. Aminata Ndiaye',
      displayTitle: 'Lecturer',
      school: null,
      avatarUrl: null,
      plan: 'free',
      theme: 'system',
      notifyResultsReady: true,
      notifyImportFinished: false,
      notifyUsage80: true,
      hasPassword: true,
      googleLinked: false,
    });
  });

  it('reports an unverified email', () => {
    expect(toUserDTO({ ...row, emailVerifiedAt: null }).emailVerified).toBe(false);
  });

  it('copies only listed fields, even if the row holds secrets', () => {
    const leaky = { ...row, passwordHash: '$argon2id$secret', sessionVersion: 4, deletedAt: null };

    const dto = toUserDTO(leaky);

    expect(JSON.stringify(dto)).not.toMatch(/argon2id|sessionVersion|deletedAt/);
  });
});
