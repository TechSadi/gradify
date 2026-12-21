import type { PublishResult, SessionMode } from '@gradify/shared';
import { toString as toQrCode } from 'qrcode';
import type { Prisma } from '../../generated/prisma/client';
import { createJoinCode } from '../../lib/ids';
import type { Tx } from '../../prisma/prisma.service';
import { SESSION_SELECT, type SessionRow, toSessionDTO } from './sessions.serializer';

const JOIN_CODE_TRIES = 10;

/** Where the session starts: a live lobby, or a scheduled window. */
export type SessionStart =
  { state: 'lobby' } | { state: 'scheduled'; opensAt: Date; closesAt: Date };

export interface NewSession {
  ownerId: string;
  examId: string;
  versionId: string;
  mode: SessionMode;
  start: SessionStart;
  timeLimitSec: number;
  /** `exam_sessions.settings`, complete (sessionSettingsSchema). */
  settings: Prisma.InputJsonObject;
  maxStudents: number;
}

/**
 * Creates a session with a join code no active session has (the partial unique index). Shared by
 * publishing and Run again.
 */
export async function createSessionRow(tx: Tx, input: NewSession): Promise<SessionRow> {
  const { start, ...fields } = input;
  for (let tries = 0; tries < JOIN_CODE_TRIES; tries++) {
    const [created] = await tx.examSession.createManyAndReturn({
      data: { ...fields, ...start, joinCode: createJoinCode() },
      // Creates nothing when the code is taken. An error would end the transaction.
      skipDuplicates: true,
      select: SESSION_SELECT,
    });
    if (created) return created;
  }
  throw new Error(`No free join code after ${JOIN_CODE_TRIES} tries`);
}

/** The session, its join link and the link's QR code, as publish and Run again return them. */
export async function toPublishResult(
  session: SessionRow,
  now: number,
  appUrl: string,
): Promise<PublishResult> {
  const joinUrl = new URL(`/j/${session.joinCode}`, appUrl).href;
  return {
    session: toSessionDTO(session, now),
    joinUrl,
    qrSvg: await toQrCode(joinUrl, { type: 'svg', color: { dark: '#253041', light: '#ffffff' } }),
  };
}
