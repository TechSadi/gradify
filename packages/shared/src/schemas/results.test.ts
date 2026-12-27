import { describe, expect, it } from 'vitest';
import { PARTICIPANT_FLAG_TYPES, TIMELINE_EVENT_TYPES, VIOLATION_TYPES } from '../types/realtime';
import {
  exportQuerySchema,
  participantDetailsSchema,
  RESULTS_DISTRIBUTION_BINS,
  RESULTS_QUESTION_TITLE_LENGTH,
  RESULTS_TRENDS_LIMIT,
  sessionResultsSchema,
  sessionStudentsSchema,
  sessionTrendsSchema,
} from './results';

const results = {
  session: {
    id: '0190a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5b',
    examTitle: 'Data Structures — Quiz 3',
    mode: 'live',
    state: 'ended',
    versionNo: 2,
    endedAt: '2026-12-20T10:30:00.000Z',
  },
  summary: {
    submitted: 38,
    participants: 38,
    averagePercent: 71,
    medianPercent: 73,
    highestPercent: 100,
    averageDurationSec: 789,
  },
  distribution: [0, 1, 2, 0, 0, 1, 11, 6, 14, 3],
  questions: [
    {
      questionId: '0190a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5c',
      position: 1,
      title: 'What is the time complexity of binary search?',
      type: 'mcq',
      percentCorrect: 84,
      discrimination: 0.42,
      averageTimeSec: 31,
      commonWrongAnswer: 'O(n)',
    },
  ],
  computedAt: '2026-12-20T10:31:00.000Z',
};

describe('sessionResultsSchema', () => {
  it('accepts the results of a session', () => {
    expect(sessionResultsSchema.parse(results)).toEqual(results);
  });

  it('has ten distribution bins', () => {
    expect(RESULTS_DISTRIBUTION_BINS).toBe(10);
    expect(sessionResultsSchema.safeParse({ ...results, distribution: [1, 2, 3] }).success).toBe(
      false,
    );
  });

  it('has no percentages before anyone submits, and the session may still run', () => {
    const empty = {
      ...results,
      session: { ...results.session, state: 'running', endedAt: null },
      summary: {
        submitted: 0,
        participants: 4,
        averagePercent: null,
        medianPercent: null,
        highestPercent: null,
        averageDurationSec: null,
      },
      distribution: Array.from({ length: 10 }, () => 0),
      questions: [
        {
          ...results.questions[0],
          percentCorrect: null,
          discrimination: null,
          averageTimeSec: null,
          commonWrongAnswer: null,
        },
      ],
    };
    expect(sessionResultsSchema.parse(empty)).toEqual(empty);
  });

  it('keeps percentages between 0 and 100', () => {
    const over = { ...results, summary: { ...results.summary, highestPercent: 101 } };
    expect(sessionResultsSchema.safeParse(over).success).toBe(false);
    const fraction = { ...results, summary: { ...results.summary, averagePercent: 70.5 } };
    expect(sessionResultsSchema.safeParse(fraction).success).toBe(false);
  });

  it('limits the question title', () => {
    const long = 'x'.repeat(RESULTS_QUESTION_TITLE_LENGTH + 1);
    const withLong = { ...results, questions: [{ ...results.questions[0], title: long }] };
    expect(sessionResultsSchema.safeParse(withLong).success).toBe(false);
  });

  it('refuses answers or anything else that could leak', () => {
    const leaks = [
      { ...results, answers: [] },
      { ...results, session: { ...results.session, ownerId: 'x' } },
      { ...results, summary: { ...results.summary, scores: [1] } },
      { ...results, questions: [{ ...results.questions[0], correct: { optionId: 'a' } }] },
      { ...results, questions: [{ ...results.questions[0], explanation: 'because' }] },
    ];
    for (const leak of leaks) expect(sessionResultsSchema.safeParse(leak).success).toBe(false);
  });
});

describe('sessionResultsSchema question analytics', () => {
  const withQuestion = (patch: Record<string, unknown>) => ({
    ...results,
    questions: [{ ...results.questions[0], ...patch }],
  });

  it('keeps the discrimination index between -1 and 1', () => {
    expect(sessionResultsSchema.safeParse(withQuestion({ discrimination: -1 })).success).toBe(true);
    expect(sessionResultsSchema.safeParse(withQuestion({ discrimination: 1 })).success).toBe(true);
    expect(sessionResultsSchema.safeParse(withQuestion({ discrimination: 1.01 })).success).toBe(
      false,
    );
    expect(sessionResultsSchema.safeParse(withQuestion({ discrimination: -1.5 })).success).toBe(
      false,
    );
  });

  it('knows only the three question types', () => {
    for (const type of ['mcq', 'true_false', 'fill_blank']) {
      expect(sessionResultsSchema.safeParse(withQuestion({ type })).success).toBe(true);
    }
    expect(sessionResultsSchema.safeParse(withQuestion({ type: 'essay' })).success).toBe(false);
  });

  it('has a whole, non-negative average time', () => {
    expect(sessionResultsSchema.safeParse(withQuestion({ averageTimeSec: 1.5 })).success).toBe(
      false,
    );
    expect(sessionResultsSchema.safeParse(withQuestion({ averageTimeSec: -1 })).success).toBe(
      false,
    );
  });
});

const student = {
  participantId: '0190a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a60',
  name: 'Aminata K.',
  status: 'submitted',
  score: 14,
  maxScore: 15,
  percent: 93,
  durationSec: 662,
  submitReason: 'student',
  rank: 1,
  flagCount: 0,
  noFullscreen: false,
};

describe('sessionStudentsSchema', () => {
  it('accepts submitted and unsubmitted students', () => {
    const students = {
      students: [
        student,
        { ...student, score: 12.5, rank: 2, submitReason: 'time_up' },
        {
          ...student,
          participantId: '0190a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a61',
          status: 'in_progress',
          score: null,
          maxScore: null,
          percent: null,
          durationSec: null,
          submitReason: null,
          rank: null,
        },
      ],
    };
    expect(sessionStudentsSchema.parse(students)).toEqual(students);
  });

  it('refuses any per-question answer on a student row', () => {
    const leaks = [
      { ...student, answers: [] },
      { ...student, response: { optionId: 'o1' } },
      { ...student, isCorrect: true },
      { ...student, questionId: '0190a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a62' },
      { ...student, timeSpentMs: 1000 },
    ];
    for (const leak of leaks) {
      expect(sessionStudentsSchema.safeParse({ students: [leak] }).success).toBe(false);
    }
    expect(sessionStudentsSchema.safeParse({ students: [], answers: [] }).success).toBe(false);
  });

  it('ranks from 1', () => {
    expect(sessionStudentsSchema.safeParse({ students: [{ ...student, rank: 0 }] }).success).toBe(
      false,
    );
  });
});

const trend = {
  sessionId: '0190a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a63',
  date: '2026-12-20T10:00:00.000Z',
  versionNo: 2,
  submitted: 38,
  average: 71,
  median: 73,
  current: true,
};

describe('sessionTrendsSchema', () => {
  it('accepts sessions of the same exam', () => {
    const trends = {
      sessions: [trend, { ...trend, current: false, submitted: 0, average: null, median: null }],
    };
    expect(sessionTrendsSchema.parse(trends)).toEqual(trends);
  });

  it('has a limit and nothing else per session', () => {
    expect(RESULTS_TRENDS_LIMIT).toBe(20);
    const many = { sessions: Array.from({ length: RESULTS_TRENDS_LIMIT + 1 }, () => trend) };
    expect(sessionTrendsSchema.safeParse(many).success).toBe(false);
    expect(sessionTrendsSchema.safeParse({ sessions: [{ ...trend, scores: [1] }] }).success).toBe(
      false,
    );
  });
});

const details = {
  participantId: '0190a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a64',
  name: 'Aminata Diallo',
  joinCode: '482913',
  status: 'submitted',
  score: 13,
  maxScore: 15,
  percent: 87,
  startedAt: '2026-12-09T14:01:00.000Z',
  submittedAt: '2026-12-09T14:12:28.000Z',
  durationSec: 688,
  submitReason: 'student',
  rank: 4,
  rankedCount: 38,
  monitoring: 'strict',
  flagCount: 2,
  events: [
    { type: 'tab_hidden', at: '2026-12-09T14:05:00.000Z', durationMs: 9000 },
    { type: 'fullscreen_exit', at: '2026-12-09T14:09:00.000Z', durationMs: null },
  ],
};

describe('participantDetailsSchema', () => {
  it('accepts a submitted student with their monitoring events', () => {
    expect(participantDetailsSchema.parse(details)).toEqual(details);
  });

  it('accepts a student who has not started', () => {
    const waiting = {
      ...details,
      status: 'not_started',
      score: null,
      percent: null,
      startedAt: null,
      submittedAt: null,
      durationSec: null,
      submitReason: null,
      rank: null,
      flagCount: 0,
      events: [],
    };
    expect(participantDetailsSchema.parse(waiting)).toEqual(waiting);
  });

  it('counts another device as a flag, but not as a violation', () => {
    expect(VIOLATION_TYPES).toEqual(['tab_hidden', 'window_blur', 'fullscreen_exit']);
    expect(PARTICIPANT_FLAG_TYPES).toEqual([...VIOLATION_TYPES, 'multiple_devices']);
  });

  it('lists every recorded type in the timeline, and nothing else', () => {
    const accepts = (type: string) =>
      participantDetailsSchema.safeParse({ ...details, events: [{ ...details.events[0], type }] })
        .success;
    expect(TIMELINE_EVENT_TYPES).toEqual([
      ...PARTICIPANT_FLAG_TYPES,
      'fullscreen_unsupported',
      'copy_blocked',
      'paste_blocked',
      'context_menu_blocked',
    ]);
    for (const type of TIMELINE_EVENT_TYPES) expect(accepts(type)).toBe(true);
    for (const type of ['reconnected', 'answer_saved']) expect(accepts(type)).toBe(false);
  });

  it('checks the join code, dates and rank', () => {
    const bad = [
      { ...details, joinCode: '48291' },
      { ...details, joinCode: '48291a' },
      { ...details, startedAt: '14:01' },
      { ...details, rank: 0 },
      { ...details, rankedCount: -1 },
      { ...details, monitoring: 'loose' },
      { ...details, events: [{ ...details.events[0], durationMs: 1.5 }] },
    ];
    for (const value of bad) expect(participantDetailsSchema.safeParse(value).success).toBe(false);
  });

  it('refuses any per-question answer', () => {
    const leaks = [
      { ...details, answers: [] },
      { ...details, response: { optionId: 'o1' } },
      { ...details, isCorrect: true },
      { ...details, questionId: '0190a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a62' },
      { ...details, timeSpentMs: 1000 },
      { ...details, events: [{ ...details.events[0], details: { questionId: 'x' } }] },
      { ...details, events: [{ ...details.events[0], details: { pairHash: 'x' } }] },
    ];
    for (const leak of leaks) expect(participantDetailsSchema.safeParse(leak).success).toBe(false);
  });
});

describe('exportQuerySchema', () => {
  it('accepts an IANA time zone, UTC, or none', () => {
    expect(exportQuerySchema.parse({ tz: 'Africa/Banjul' })).toEqual({ tz: 'Africa/Banjul' });
    expect(exportQuerySchema.parse({ tz: 'America/New_York' }).tz).toBe('America/New_York');
    expect(exportQuerySchema.parse({ tz: 'UTC' })).toEqual({ tz: 'UTC' });
    expect(exportQuerySchema.parse({})).toEqual({});
  });

  it('rejects an unknown zone, a long value and unknown keys', () => {
    expect(exportQuerySchema.safeParse({ tz: 'Mars/Base' }).success).toBe(false);
    expect(exportQuerySchema.safeParse({ tz: '' }).success).toBe(false);
    expect(exportQuerySchema.safeParse({ tz: `Europe/${'a'.repeat(64)}` }).success).toBe(false);
    expect(exportQuerySchema.safeParse({ tz: 'UTC', format: 'csv' }).success).toBe(false);
    expect(exportQuerySchema.safeParse({ tz: ['UTC', 'UTC'] }).success).toBe(false);
  });
});
