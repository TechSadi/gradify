import { describe, expect, it } from 'vitest';
import type { ServerEventPayloads } from '../events';
import {
  type AttemptResult,
  attemptResultSchema,
  joinCodeSchema,
  joinResponseSchema,
  joinSchema,
  lookupSchema,
  studentAttemptSchema,
  studentNameSchema,
  studentSessionInfoSchema,
  SUBMIT_REASONS,
  submitAttemptBodySchema,
  toNameKey,
} from './student';

const LENGTH_MESSAGE = 'Enter your full name (2–60 letters).';
const CHARS_MESSAGE = 'Use letters, spaces, apostrophes, dots or hyphens only.';

const nameOf = (input: string) => studentNameSchema.parse(input);
const errorOf = (input: unknown) => {
  const result = studentNameSchema.safeParse(input);
  expect(result.success).toBe(false);
  return result.error?.issues[0]?.message;
};

describe('studentNameSchema', () => {
  it('accepts 2 and 60 letters', () => {
    expect(nameOf('Al')).toBe('Al');
    expect(nameOf('a'.repeat(60))).toBe('a'.repeat(60));
  });

  it('refuses 1 and 61 letters', () => {
    expect(errorOf('A')).toBe(LENGTH_MESSAGE);
    expect(errorOf('a'.repeat(61))).toBe(LENGTH_MESSAGE);
  });

  it('refuses an empty name or only spaces', () => {
    expect(errorOf('')).toBe(LENGTH_MESSAGE);
    expect(errorOf('    ')).toBe(LENGTH_MESSAGE);
    expect(errorOf('\t\n ')).toBe(LENGTH_MESSAGE);
  });

  it('trims the edges and collapses inner spaces', () => {
    expect(nameOf('  Aminata   Diallo \t')).toBe('Aminata Diallo');
    expect(nameOf('Aminata\u00a0\u00a0Diallo')).toBe('Aminata Diallo');
  });

  it('counts letters after trimming', () => {
    expect(nameOf(`  ${'a'.repeat(60)}  `)).toBe('a'.repeat(60));
    expect(errorOf('  A  ')).toBe(LENGTH_MESSAGE);
  });

  it('accepts accents, composed or decomposed, and stores them composed', () => {
    expect(nameOf('José Núñez')).toBe('José Núñez');
    const decomposed = 'Jose\u0301';
    expect(nameOf(decomposed)).toBe('José');
    expect(nameOf(decomposed)).toHaveLength(4);
  });

  it('counts a decomposed accent as one letter', () => {
    // 59 letters and one é written as e + combining accent: 60 after NFC.
    expect(nameOf(`${'a'.repeat(59)}e\u0301`)).toHaveLength(60);
  });

  it('accepts Arabic, CJK and other scripts', () => {
    expect(nameOf('فاطمة الزهراء')).toBe('فاطمة الزهراء');
    expect(nameOf('王小明')).toBe('王小明');
    expect(nameOf('Ngozi Ọkọnkwọ')).toBe('Ngozi Ọkọnkwọ');
    expect(nameOf('Дмитрий')).toBe('Дмитрий');
  });

  it('accepts dots, apostrophes and hyphens, straight or curly', () => {
    expect(nameOf("Mary-Jane O'Neil Jr.")).toBe("Mary-Jane O'Neil Jr.");
    expect(nameOf('N’Golo Kanté')).toBe("N'Golo Kanté");
  });

  it('refuses digits', () => {
    expect(errorOf('Student 1')).toBe(CHARS_MESSAGE);
    expect(errorOf('١٢٣ أحمد')).toBe(CHARS_MESSAGE);
  });

  it('refuses emoji', () => {
    expect(errorOf('Ama 😀')).toBe(CHARS_MESSAGE);
    expect(errorOf('Ama ❤️')).toBe(CHARS_MESSAGE);
  });

  it('refuses NUL and other control characters', () => {
    expect(errorOf('Ama\u0000Owusu')).toBe(CHARS_MESSAGE);
    expect(errorOf('Ama\u200bOwusu')).toBe(CHARS_MESSAGE);
  });

  it('refuses symbols and markup', () => {
    expect(errorOf('<script>')).toBe(CHARS_MESSAGE);
    expect(errorOf('Ama_Owusu')).toBe(CHARS_MESSAGE);
    expect(errorOf('Ama@Owusu')).toBe(CHARS_MESSAGE);
  });

  it('needs at least one letter', () => {
    expect(errorOf("-.'")).toBe(CHARS_MESSAGE);
    expect(errorOf('. -')).toBe(CHARS_MESSAGE);
  });

  it('refuses a name that is not a string or is huge', () => {
    expect(errorOf(42)).toBeDefined();
    expect(errorOf('a'.repeat(10_000))).toBe(LENGTH_MESSAGE);
  });
});

describe('toNameKey', () => {
  it('is the same for case, accent and spacing variants', () => {
    const key = toNameKey('José Núñez');
    expect(toNameKey('jose nunez')).toBe(key);
    expect(toNameKey('JOSÉ  NÚÑEZ')).toBe(key);
    expect(toNameKey(' Jose\u0301 Nu\u0301n\u0303ez ')).toBe(key);
  });

  it('treats curly and straight apostrophes alike', () => {
    expect(toNameKey('N’Golo')).toBe(toNameKey("n'golo"));
  });

  it('keeps different names apart', () => {
    expect(toNameKey('Ama Owusu')).not.toBe(toNameKey('Ama Owusua'));
    expect(toNameKey('王小明')).toBe('王小明');
  });
});

describe('joinCodeSchema', () => {
  const CODE_MESSAGE = 'Codes are 6 digits, like 482 913.';

  it('accepts 6 digits, with or without spaces', () => {
    expect(joinCodeSchema.parse('482913')).toBe('482913');
    expect(joinCodeSchema.parse('482 913')).toBe('482913');
    expect(joinCodeSchema.parse(' 48 29 13 ')).toBe('482913');
  });

  it.each(['48291', '4829134', '48291a', 'abcdef', '', '４８２９１３'])('refuses %j', (code) => {
    const result = joinCodeSchema.safeParse(code);
    expect(result.success).toBe(false);
    expect(result.error?.issues[0]?.message).toBe(CODE_MESSAGE);
  });
});

describe('request and response schemas', () => {
  it('parse a lookup and a join', () => {
    expect(lookupSchema.parse({ code: '482 913' })).toEqual({ code: '482913' });
    expect(joinSchema.parse({ code: '482913', name: '  Ama  Owusu ' })).toEqual({
      code: '482913',
      name: 'Ama Owusu',
    });
  });

  const info = {
    sessionId: '0193b3c4-5d6e-7f80-8a9b-0c1d2e3f4a5b',
    joinCode: '482913',
    mode: 'live',
    state: 'lobby',
    examTitle: 'Data Structures',
    teacherName: 'Dr. Mensah',
    questionCount: 15,
    timeLimitSec: 1800,
    opensAt: null,
    closesAt: null,
    instructions: 'Answer every question. No notes.',
    monitoring: 'standard',
  };

  it('describe the session a student sees', () => {
    expect(studentSessionInfoSchema.parse(info)).toEqual(info);
    expect(
      joinResponseSchema.parse({
        participant: { id: info.sessionId, name: 'Ama Owusu' },
        session: info,
        accessToken: 'a.b.c',
      }).session,
    ).toEqual(info);
  });

  it('let nothing else into the session a student sees', () => {
    expect(studentSessionInfoSchema.safeParse({ ...info, maxStudents: 150 }).success).toBe(false);
  });

  it('carry the instructions, which may be empty but not left out', () => {
    expect(studentSessionInfoSchema.parse({ ...info, instructions: null }).instructions).toBeNull();
    const { instructions: _instructions, ...withoutInstructions } = info;
    expect(studentSessionInfoSchema.safeParse(withoutInstructions).success).toBe(false);
  });

  it('carry the monitoring level, shown before Start, which is required', () => {
    for (const monitoring of ['off', 'standard', 'strict']) {
      expect(studentSessionInfoSchema.parse({ ...info, monitoring }).monitoring).toBe(monitoring);
    }
    expect(studentSessionInfoSchema.safeParse({ ...info, monitoring: 'loose' }).success).toBe(
      false,
    );
    const { monitoring: _monitoring, ...withoutMonitoring } = info;
    expect(studentSessionInfoSchema.safeParse(withoutMonitoring).success).toBe(false);
  });
});

describe('studentAttemptSchema', () => {
  const QUESTION_ID = '0193b3c4-5d6e-7f80-8a9b-0c1d2e3f4a51';
  const attempt = {
    attempt: {
      id: '0193b3c4-5d6e-7f80-8a9b-0c1d2e3f4a50',
      status: 'in_progress',
      startedAt: 1_796_112_000_000,
      deadlineAt: 1_796_113_800_000,
      questionCount: 1,
    },
    questions: [
      {
        id: QUESTION_ID,
        number: 1,
        type: 'mcq',
        stem: 'Which structure is LIFO?',
        points: 2,
        options: [
          { id: 'o2', text: 'Stack' },
          { id: 'o1', text: 'Queue' },
        ],
      },
    ],
    answers: { [QUESTION_ID]: { response: { optionId: 'o2' }, clientSeq: 3 } },
    flags: [],
    serverNow: 1_796_112_000_500,
    monitoring: 'standard',
    instructions: null,
    session: { state: 'running', pausedAt: null },
  };

  it('describes the attempt a student gets on start and read', () => {
    expect(studentAttemptSchema.parse(attempt)).toEqual(attempt);
  });

  it("carries the session's state and pause, so a reload knows the exam is paused", () => {
    const paused = { ...attempt, session: { state: 'paused', pausedAt: 1_796_112_100_000 } };
    expect(studentAttemptSchema.parse(paused).session).toEqual(paused.session);
    const { session: _session, ...withoutSession } = attempt;
    expect(studentAttemptSchema.safeParse(withoutSession).success).toBe(false);
    for (const session of [
      { state: 'frozen', pausedAt: null },
      { state: 'paused', pausedAt: '2026-12-01T10:30:00.000Z' },
      { state: 'running' },
      { state: 'running', pausedAt: null, endsAt: 1 },
    ]) {
      expect(studentAttemptSchema.safeParse({ ...attempt, session }).success).toBe(false);
    }
  });

  it('accepts an attempt with no answers yet', () => {
    expect(studentAttemptSchema.parse({ ...attempt, answers: {} }).answers).toEqual({});
  });

  it('refuses any extra field, so no answer key can slip in', () => {
    const [question] = attempt.questions;
    const leaks = [
      { ...attempt, correct: { optionId: 'o2' } },
      { ...attempt, attempt: { ...attempt.attempt, score: 2 } },
      { ...attempt, questions: [{ ...question, correct: { optionId: 'o2' } }] },
      { ...attempt, questions: [{ ...question, explanation: 'Last in, first out.' }] },
      { ...attempt, questions: [{ ...question, matchRules: {} }] },
      {
        ...attempt,
        answers: { [QUESTION_ID]: { response: { optionId: 'o2' }, clientSeq: 3, isCorrect: true } },
      },
    ];
    for (const leak of leaks) expect(studentAttemptSchema.safeParse(leak).success).toBe(false);
  });

  it('has times as epoch milliseconds', () => {
    const iso = { ...attempt.attempt, deadlineAt: '2026-12-01T10:30:00.000Z' };
    expect(studentAttemptSchema.safeParse({ ...attempt, attempt: iso }).success).toBe(false);
  });
});

describe('submitAttemptBodySchema', () => {
  const submitKey = '0193b3c4-5d6e-7f80-8a9b-0c1d2e3f4a52';

  it('takes only a submit key', () => {
    expect(submitAttemptBodySchema.parse({ submitKey })).toEqual({ submitKey });
  });

  it('refuses extra fields: the server picks the reason and never takes a score or flags', () => {
    for (const extra of [{ reason: 'student' }, { score: 5 }, { flags: [] }]) {
      expect(submitAttemptBodySchema.safeParse({ submitKey, ...extra }).success).toBe(false);
    }
  });

  it('refuses a key that is not a UUID, or none', () => {
    for (const body of [{ submitKey: '42' }, { submitKey: '' }, { submitKey: 7 }, {}]) {
      expect(submitAttemptBodySchema.safeParse(body).success).toBe(false);
    }
  });
});

describe('attemptResultSchema', () => {
  const result: AttemptResult = {
    attemptId: '0193b3c4-5d6e-7f80-8a9b-0c1d2e3f4a50',
    reason: 'student',
    score: 12,
    maxScore: 15,
    percent: 80,
  };

  it('describes the score only', () => {
    expect(attemptResultSchema.parse(result)).toEqual(result);
    expect(Object.keys(attemptResultSchema.shape).sort()).toEqual(
      ['attemptId', 'maxScore', 'percent', 'reason', 'score'].sort(),
    );
  });

  it('takes every submit reason and fractional points', () => {
    for (const reason of SUBMIT_REASONS) {
      expect(attemptResultSchema.safeParse({ ...result, reason }).success).toBe(true);
    }
    expect(attemptResultSchema.safeParse({ ...result, score: 1.5 }).success).toBe(true);
    expect(attemptResultSchema.safeParse({ ...result, reason: 'other' }).success).toBe(false);
  });

  it('refuses any extra field, so no answers or keys can slip in', () => {
    for (const leak of [{ answers: {} }, { questions: [] }, { correct: 'o2' }]) {
      expect(attemptResultSchema.safeParse({ ...result, ...leak }).success).toBe(false);
    }
  });

  it('has a whole percent and a UUID attempt id', () => {
    expect(attemptResultSchema.safeParse({ ...result, percent: 80.5 }).success).toBe(false);
    expect(attemptResultSchema.safeParse({ ...result, attemptId: '42' }).success).toBe(false);
  });

  it('is the payload of attempt:submitted', () => {
    const payload: ServerEventPayloads['attempt:submitted'] = result;
    const back: AttemptResult = payload;
    expect(back).toBe(result);
  });
});
