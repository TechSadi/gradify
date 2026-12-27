import {
  type ParticipantFlagType,
  PARTICIPANT_FLAG_TYPES,
  type TimelineEventType,
} from '@gradify/shared';
import type { PrismaService } from '../../prisma/prisma.service';

/** What a teacher's lists show of an attempt's stored events, besides its `violationCount`. */
export interface FlagSummary {
  /** `multiple_devices` rows: flags, but never violations. */
  devices: number;
  /** The latest flag (PARTICIPANT_FLAG_TYPES), never a blocked action. Epoch ms. */
  lastFlag: { type: ParticipantFlagType; at: number } | null;
  /** The browser has no full screen. Not a flag. */
  noFullscreen: boolean;
}

export const NO_FLAGS: FlagSummary = { devices: 0, lastFlag: null, noFullscreen: false };

const SUMMARY_TYPES = [
  ...PARTICIPANT_FLAG_TYPES,
  'fullscreen_unsupported',
] as const satisfies readonly TimelineEventType[];

/** `flagCount` of every teacher view: violations, which can outnumber the rows, plus devices. */
export function flagCountOf(violationCount: number, { devices }: FlagSummary): number {
  return violationCount + devices;
}

/**
 * The session's summaries by attempt id; an attempt without such events has none. Grouped by the
 * database, at most one row per attempt and type: the roster loads up to once a second, and
 * Prisma's nested `take: 1` would read every event of every attempt. The caller has checked
 * ownership.
 */
export async function loadFlagSummaries(
  db: Pick<PrismaService, 'integrityEvent'>,
  sessionId: string,
): Promise<Map<string, FlagSummary>> {
  const groups = await db.integrityEvent.groupBy({
    by: ['attemptId', 'type'],
    where: { type: { in: [...SUMMARY_TYPES] }, attempt: { sessionId } },
    _count: { _all: true },
    _max: { at: true },
    // The same answer every time when two flags share a millisecond.
    orderBy: [{ attemptId: 'asc' }, { type: 'asc' }],
  });

  const summaries = new Map<string, FlagSummary>();
  for (const { attemptId, type, _count, _max } of groups) {
    const summary = summaries.get(attemptId) ?? { ...NO_FLAGS };
    summaries.set(attemptId, summary);
    if (type === 'fullscreen_unsupported') {
      summary.noFullscreen = true;
      continue;
    }
    if (type === 'multiple_devices') summary.devices = _count._all;
    const at = _max.at?.getTime();
    if (at !== undefined && (!summary.lastFlag || at > summary.lastFlag.at)) {
      summary.lastFlag = { type: type as ParticipantFlagType, at };
    }
  }
  return summaries;
}
