import type { ExecutionContext } from '@nestjs/common';
import { TokensService } from '../../modules/auth/tokens';
import type { PrismaService } from '../../prisma/prisma.service';
import type { StudentRequest } from '../decorators/currentParticipant.decorator';
import { StudentGuard } from './student.guard';

const HOUR_MS = 3_600_000;
const PARTICIPANT_ID = '0193b3c4-5d6e-7f80-8a9b-0c1d2e3f4a5c';
const SESSION_ID = '0193b3c4-5d6e-7f80-8a9b-0c1d2e3f4a5d';
const TOKEN_HASH = 'ab'.repeat(32);

const tokens = new TokensService({ JWT_SECRET: 's'.repeat(64), ACCESS_TOKEN_TTL_SECONDS: 900 });
const studentToken = tokens.signStudent({
  participantId: PARTICIPANT_ID,
  sessionId: SESSION_ID,
  tokenHash: TOKEN_HASH,
});

const openSession = {
  state: 'lobby',
  opensAt: null,
  closesAt: null,
  endsAt: null,
  endedAt: null,
  createdAt: new Date(),
};
const stored = (overrides: object = {}, session: object = {}) => ({
  id: PARTICIPANT_ID,
  sessionId: SESSION_ID,
  tokenHash: TOKEN_HASH,
  session: { ...openSession, ...session },
  ...overrides,
});

function setup(participant: ReturnType<typeof stored> | null) {
  const findFirst = jest.fn().mockResolvedValue(participant);
  const prisma = { participant: { findFirst } } as unknown as PrismaService;
  const guard = new StudentGuard(tokens, prisma);
  const check = async (authorization?: string) => {
    const req = { headers: authorization ? { authorization } : {} } as StudentRequest;
    const context = {
      switchToHttp: () => ({ getRequest: () => req }),
    } as unknown as ExecutionContext;
    const allowed = await guard.canActivate(context);
    return { allowed, req };
  };
  return { check, findFirst };
}

const refusedWith = (code: string) => expect.objectContaining({ code });

describe('StudentGuard', () => {
  it('lets the participant in and remembers who they are', async () => {
    const { check, findFirst } = setup(stored());

    const { allowed, req } = await check(`Bearer ${studentToken}`);

    expect(allowed).toBe(true);
    expect(req.participant).toEqual({ id: PARTICIPANT_ID, sessionId: SESSION_ID });
    expect(findFirst).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: PARTICIPANT_ID, sessionId: SESSION_ID } }),
    );
  });

  it('refuses a request without a token', async () => {
    await expect(setup(stored()).check()).rejects.toThrow(refusedWith('UNAUTHENTICATED'));
    await expect(setup(stored()).check(`Basic ${studentToken}`)).rejects.toThrow(
      refusedWith('UNAUTHENTICATED'),
    );
  });

  it('refuses a teacher token', async () => {
    const teacher = tokens.signAccess({ id: PARTICIPANT_ID, sessionVersion: 0 });

    await expect(setup(stored()).check(`Bearer ${teacher}`)).rejects.toThrow(
      refusedWith('UNAUTHENTICATED'),
    );
  });

  it('refuses an unknown participant or another session', async () => {
    await expect(setup(null).check(`Bearer ${studentToken}`)).rejects.toThrow(
      refusedWith('UNAUTHENTICATED'),
    );
  });

  it('refuses a participant who continued on another device', async () => {
    const { check } = setup(stored({ tokenHash: 'cd'.repeat(32) }));

    await expect(check(`Bearer ${studentToken}`)).rejects.toThrow(
      refusedWith('PARTICIPANT_REPLACED'),
    );
  });

  it('lets students in up to 24 h after the session ended, not later', async () => {
    const endedAt = (hoursAgo: number) => ({
      state: 'ended',
      endedAt: new Date(Date.now() - hoursAgo * HOUR_MS),
    });

    await expect(setup(stored({}, endedAt(23))).check(`Bearer ${studentToken}`)).resolves.toEqual(
      expect.objectContaining({ allowed: true }),
    );
    await expect(setup(stored({}, endedAt(25))).check(`Bearer ${studentToken}`)).rejects.toThrow(
      refusedWith('UNAUTHENTICATED'),
    );
  });

  it('counts a scheduled window that closed more than 24 h ago as ended', async () => {
    const session = {
      state: 'scheduled',
      opensAt: new Date(Date.now() - 30 * HOUR_MS),
      closesAt: new Date(Date.now() - 25 * HOUR_MS),
    };

    await expect(setup(stored({}, session)).check(`Bearer ${studentToken}`)).rejects.toThrow(
      refusedWith('UNAUTHENTICATED'),
    );
  });
});
