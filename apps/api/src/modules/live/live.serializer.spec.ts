import { DEFAULT_DELIVERY, GRACE_SEC, type RosterRow, type SessionSettings } from '@gradify/shared';
import { Prisma } from '../../generated/prisma/client';
import type { FlagSummary } from '../integrity/flagSummary';
import {
  countRoster,
  type LiveSessionRow,
  type RosterParticipantRow,
  toLiveSession,
  toRosterRow,
} from './live.serializer';

const NOW = Date.parse('2026-12-20T12:00:00Z');
const SESSION_ID = '0193b3c4-5d6e-7f80-8a9b-0c1d2e3f4a5c';
const JOIN_URL = 'http://localhost:3000/j/482913';

const { mode: _mode, ...choices } = DEFAULT_DELIVERY;
const SETTINGS: SessionSettings = {
  ...choices,
  autoSubmitAtZero: true,
  oneMinuteSound: true,
  showScoreAfterSubmit: true,
  graceSec: GRACE_SEC,
};

const session: LiveSessionRow = {
  id: SESSION_ID,
  mode: 'live',
  state: 'lobby',
  joinCode: '482913',
  timeLimitSec: 900,
  startedAt: null,
  endsAt: null,
  pausedAt: null,
  opensAt: null,
  closesAt: null,
  maxStudents: 150,
  settings: { ...SETTINGS },
  createdAt: new Date('2026-12-20T11:00:00Z'),
  version: {
    questionCount: 15,
    snapshot: {
      title: 'Data Structures — Quiz 3',
      questions: [{ id: 'q1', correct: { optionId: 'o2' }, explanation: 'secret' }],
    },
  },
};

const participant = (overrides: Partial<RosterParticipantRow> = {}): RosterParticipantRow => ({
  id: 'p1',
  name: 'Ana Lopez',
  joinedAt: new Date('2026-12-20T11:30:00Z'),
  attempt: null,
  ...overrides,
});

const flags = (overrides: Partial<FlagSummary> = {}): FlagSummary => ({
  devices: 0,
  lastFlag: null,
  noFullscreen: false,
  ...overrides,
});

const attempt = (
  overrides: Partial<NonNullable<RosterParticipantRow['attempt']>> = {},
): NonNullable<RosterParticipantRow['attempt']> => ({
  id: 'a1',
  status: 'in_progress',
  score: null,
  submittedAt: null,
  violationCount: 0,
  _count: { answers: 4 },
  ...overrides,
});

const row = (status: RosterRow['status'], flagCount = 0): RosterRow => ({
  participantId: status,
  name: status,
  joinedAt: NOW,
  status,
  answered: 0,
  total: 15,
  score: null,
  submittedAt: null,
  flagCount,
  lastFlag: null,
  noFullscreen: false,
});

describe('toLiveSession', () => {
  it('maps the session for its owner, with times in epoch ms', () => {
    expect(toLiveSession(session, JOIN_URL, NOW)).toEqual({
      id: SESSION_ID,
      examTitle: 'Data Structures — Quiz 3',
      mode: 'live',
      state: 'lobby',
      joinCode: '482913',
      joinUrl: JOIN_URL,
      questionCount: 15,
      timeLimitSec: 900,
      startedAt: null,
      endsAt: null,
      pausedAt: null,
      opensAt: null,
      closesAt: null,
      maxStudents: 150,
      settings: SETTINGS,
    });
  });

  it('gives the state at `now`, not the stored one', () => {
    const scheduled: LiveSessionRow = {
      ...session,
      mode: 'scheduled',
      state: 'scheduled',
      opensAt: new Date(NOW - 60_000),
      closesAt: new Date(NOW + 60_000),
    };

    const live = toLiveSession(scheduled, JOIN_URL, NOW);

    expect(live.state).toBe('open');
    expect(live.opensAt).toBe(NOW - 60_000);
    expect(live.closesAt).toBe(NOW + 60_000);
  });

  it('carries nothing of the answer key', () => {
    const json = JSON.stringify(toLiveSession(session, JOIN_URL, NOW));

    expect(json).not.toMatch(/correct|explanation|questions|snapshot/);
  });
});

describe('toRosterRow', () => {
  it('maps a student in the lobby (no attempt yet)', () => {
    expect(toRosterRow(participant(), 15, true)).toEqual({
      participantId: 'p1',
      name: 'Ana Lopez',
      joinedAt: Date.parse('2026-12-20T11:30:00Z'),
      status: 'waiting',
      answered: 0,
      total: 15,
      score: null,
      submittedAt: null,
      flagCount: 0,
      lastFlag: null,
      noFullscreen: false,
    });
  });

  it('shows a student without a socket as disconnected', () => {
    expect(toRosterRow(participant(), 15, false).status).toBe('disconnected');
  });

  it('maps progress and the latest flag of a student answering', () => {
    const lastFlag = { type: 'tab_hidden', at: NOW - 900_000 } as const;
    const answering = participant({ attempt: attempt({ violationCount: 2 }) });

    expect(toRosterRow(answering, 15, true, flags({ lastFlag }))).toMatchObject({
      status: 'answering',
      answered: 4,
      flagCount: 2,
      lastFlag,
      noFullscreen: false,
      score: null,
    });
  });

  it('counts other devices as flags, with or without violations', () => {
    const lastFlag = { type: 'multiple_devices', at: NOW } as const;
    const summary = flags({ devices: 2, lastFlag });

    expect(toRosterRow(participant({ attempt: attempt() }), 15, true, summary)).toMatchObject({
      flagCount: 2,
      lastFlag,
    });
    expect(
      toRosterRow(participant({ attempt: attempt({ violationCount: 3 }) }), 15, true, summary),
    ).toMatchObject({ flagCount: 5, lastFlag });
  });

  it('shows a missing full screen without making it a flag', () => {
    const mapped = toRosterRow(
      participant({ attempt: attempt() }),
      15,
      true,
      flags({ noFullscreen: true }),
    );

    expect(mapped).toMatchObject({ flagCount: 0, lastFlag: null, noFullscreen: true });
    expect(countRoster([mapped]).flagged).toBe(0);
  });

  it('gives the score only once submitted', () => {
    const score = new Prisma.Decimal('12.5');

    expect(toRosterRow(participant({ attempt: attempt({ score }) }), 15, true).score).toBeNull();
    expect(
      toRosterRow(participant({ attempt: attempt({ status: 'submitted', score }) }), 15, false),
    ).toMatchObject({ status: 'submitted', score: 12.5 });
  });

  it('gives the submit time in epoch ms once submitted, null before', () => {
    const submittedAt = new Date('2026-12-20T11:50:00Z');

    expect(toRosterRow(participant(), 15, true).submittedAt).toBeNull();
    expect(toRosterRow(participant({ attempt: attempt() }), 15, true).submittedAt).toBeNull();
    expect(
      toRosterRow(
        participant({ attempt: attempt({ status: 'submitted', submittedAt }) }),
        15,
        false,
      ).submittedAt,
    ).toBe(submittedAt.getTime());
  });

  it('has exactly the RosterRow fields: progress only, never answers', () => {
    const mapped = toRosterRow(participant({ attempt: attempt() }), 15, true);

    expect(Object.keys(mapped).sort()).toEqual(
      [
        'answered',
        'flagCount',
        'joinedAt',
        'lastFlag',
        'name',
        'noFullscreen',
        'participantId',
        'score',
        'status',
        'submittedAt',
        'total',
      ].sort(),
    );
  });
});

describe('countRoster', () => {
  it('is all zeros for an empty roster', () => {
    expect(countRoster([])).toEqual({
      joined: 0,
      waiting: 0,
      answering: 0,
      submitted: 0,
      disconnected: 0,
      flagged: 0,
    });
  });

  it('counts every row as joined, each status on its own and flagged students', () => {
    const rows = [
      row('waiting'),
      row('waiting'),
      row('answering', 1),
      row('submitted', 3),
      row('disconnected'),
    ];

    expect(countRoster(rows)).toEqual({
      joined: 5,
      waiting: 2,
      answering: 1,
      submitted: 1,
      disconnected: 1,
      flagged: 2,
    });
  });
});
