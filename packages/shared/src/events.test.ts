import { describe, expect, expectTypeOf, it } from 'vitest';
import { CLIENT_EVENTS, SERVER_EVENTS, clientEventSchemas } from './events';
import type { ClientEventAckData, ClientEventName, ServerEventPayloads } from './events';
import type { ImportJobErrorCode } from './schemas/import';
import type { SessionEndReason, SessionState } from './types/realtime';

const ID = '0193b3c4-5d6e-7f80-8a9b-0c1d2e3f4a5b';
const OTHER_ID = '0193b3c4-5d6e-7f80-8a9b-0c1d2e3f4a5c';

const save = {
  attemptId: ID,
  questionId: OTHER_ID,
  response: { optionId: 'o1' },
  clientSeq: 1,
  timeSpentMs: 400,
};

const validPayloads: Record<ClientEventName, Record<string, unknown>> = {
  'live:watch': { sessionId: ID },
  'live:unwatch': { sessionId: ID },
  'session:start': { sessionId: ID },
  'session:pause': { sessionId: ID },
  'session:resume': { sessionId: ID },
  'session:end': { sessionId: ID },
  'participant:allow-rejoin': { sessionId: ID, participantId: OTHER_ID },
  'attempt:watch': { attemptId: ID },
  'answer:save': save,
  'clock:ping': { clientSentAt: 1_765_000_000_000 },
  'integrity:event': { attemptId: ID, type: 'tab_hidden', at: 1_765_000_000_000, durationMs: 900 },
};
const cases = Object.entries(validPayloads) as [ClientEventName, Record<string, unknown>][];

describe('event names', () => {
  it('lists every event in SOCKET-EVENTS.md', () => {
    expect(Object.values(CLIENT_EVENTS).sort()).toEqual(Object.keys(validPayloads).sort());
    expect(Object.values(SERVER_EVENTS).sort()).toEqual(
      [
        'roster:update',
        'roster:removed',
        'session:started',
        'session:paused',
        'session:resumed',
        'session:ended',
        'lobby:count',
        'server:restarting',
        'attempt:submitted',
        'participant:replaced',
        'import:progress',
        'import:done',
        'sessions:changed',
      ].sort(),
    );
  });

  it('has one schema per client event', () => {
    expect(Object.keys(clientEventSchemas).sort()).toEqual(Object.values(CLIENT_EVENTS).sort());
  });
});

describe('clientEventSchemas', () => {
  it.each(cases)('%s accepts a valid payload', (event, payload) => {
    expect(clientEventSchemas[event].parse(payload)).toEqual(payload);
  });

  it.each(cases)('%s rejects unknown fields', (event, payload) => {
    expect(clientEventSchemas[event].safeParse({ ...payload, extra: 1 }).success).toBe(false);
  });

  it.each(cases)('%s rejects ids that are not UUIDs and missing fields', (event, payload) => {
    for (const key of Object.keys(payload)) {
      if (key.endsWith('Id')) {
        const result = clientEventSchemas[event].safeParse({ ...payload, [key]: '42' });
        expect(result.success, key).toBe(false);
      }
    }
    expect(clientEventSchemas[event].safeParse({}).success).toBe(false);
  });
});

describe('answer:save', () => {
  const schema = clientEventSchemas['answer:save'];
  const accepts = (change: object) => schema.safeParse({ ...save, ...change }).success;

  it('accepts the three response shapes', () => {
    expect(accepts({ response: { optionId: 'o2' } })).toBe(true);
    expect(accepts({ response: { value: false } })).toBe(true);
    expect(accepts({ response: { text: 'log n' } })).toBe(true);
  });

  it('rejects mixed, empty or unknown response shapes', () => {
    expect(accepts({ response: {} })).toBe(false);
    expect(accepts({ response: { optionId: 'o1', value: true } })).toBe(false);
    expect(accepts({ response: { text: 'a', isCorrect: true } })).toBe(false);
    expect(accepts({ response: { value: 'true' } })).toBe(false);
  });

  it('trims blank answers, keeps empty ones and caps them at 500 characters', () => {
    expect(schema.parse({ ...save, response: { text: '  log n ' } }).response).toEqual({
      text: 'log n',
    });
    expect(accepts({ response: { text: '' } })).toBe(true);
    expect(accepts({ response: { text: 'a'.repeat(500) } })).toBe(true);
    expect(accepts({ response: { text: 'a'.repeat(501) } })).toBe(false);
  });

  it('needs a positive whole clientSeq', () => {
    for (const clientSeq of [0, -1, 1.5, '1']) expect(accepts({ clientSeq })).toBe(false);
  });

  it('keeps timeSpentMs between 0 and one hour', () => {
    expect(accepts({ timeSpentMs: 0 })).toBe(true);
    expect(accepts({ timeSpentMs: 3_600_000 })).toBe(true);
    expect(accepts({ timeSpentMs: 3_600_001 })).toBe(false);
    expect(accepts({ timeSpentMs: -1 })).toBe(false);
  });
});

describe('integrity:event', () => {
  const schema = clientEventSchemas['integrity:event'];
  const event = { attemptId: ID, type: 'window_blur', at: 1_765_000_000_000 };

  it('does not need a duration', () => {
    expect(schema.safeParse(event).success).toBe(true);
  });

  it('refuses types only the server may record', () => {
    expect(schema.safeParse({ ...event, type: 'multiple_devices' }).success).toBe(false);
    expect(schema.safeParse({ ...event, type: 'reconnected' }).success).toBe(false);
  });
});

describe('session payloads', () => {
  it('stamps session:ended with serverNow, like the other session events', () => {
    expectTypeOf<ServerEventPayloads['session:ended']>().toEqualTypeOf<{
      sessionId: string;
      reason: SessionEndReason;
      serverNow: number;
    }>();
  });

  it('tells the teacher which session changed, and nothing else', () => {
    expectTypeOf<ServerEventPayloads['sessions:changed']>().toEqualTypeOf<{ sessionId: string }>();
    expect(SERVER_EVENTS.SESSIONS_CHANGED).toBe('sessions:changed');
  });

  it("gives attempt:watch the session's pause, so a reconnect knows the exam is paused", () => {
    expectTypeOf<ClientEventAckData['attempt:watch']>().toEqualTypeOf<{
      status: 'not_started' | 'in_progress' | 'submitted' | 'voided';
      deadlineAt: number | null;
      serverNow: number;
      sessionState: SessionState;
      pausedAt: number | null;
    }>();
  });
});

describe('import payloads', () => {
  it('ends an import with its counts, or with an error code the client knows', () => {
    expectTypeOf<ServerEventPayloads['import:done']>().toEqualTypeOf<{
      jobId: string;
      examId: string;
      status: 'review' | 'failed';
      draftCount?: number;
      needsAttention?: number;
      error?: ImportJobErrorCode;
    }>();
  });
});
