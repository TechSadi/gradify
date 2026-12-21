import { describe, expect, it } from 'vitest';
import { sessionListItemSchema, sessionListSchema } from './sessionList';

const item = {
  id: '0193b3c4-5d6e-7f80-8a9b-0c1d2e3f4a5b',
  examId: '0193b3c4-5d6e-7f80-8a9b-0c1d2e3f4a5c',
  examTitle: 'Data Structures',
  course: 'CS 201',
  mode: 'live',
  state: 'running',
  joinCode: '482913',
  opensAt: null,
  closesAt: null,
  startedAt: '2026-12-02T14:00:00.000Z',
  endsAt: '2026-12-02T14:30:00.000Z',
  pausedAt: null,
  endedAt: null,
  maxStudents: 150,
  joinedCount: 12,
  submittedCount: 3,
  createdAt: '2026-12-02T13:50:00.000Z',
};

describe('sessionListItemSchema', () => {
  it('accepts a live session', () => {
    expect(sessionListItemSchema.parse(item)).toEqual(item);
  });

  it('accepts an ended scheduled session without a course or a code', () => {
    const ended = {
      ...item,
      course: null,
      mode: 'scheduled',
      state: 'ended',
      joinCode: null,
      opensAt: '2026-11-28T09:00:00.000Z',
      closesAt: '2026-11-28T18:00:00.000Z',
      startedAt: null,
      endsAt: null,
      endedAt: '2026-11-28T18:00:00.000Z',
    };
    expect(sessionListItemSchema.parse(ended)).toEqual(ended);
  });

  it('refuses private columns, bad codes and negative counts', () => {
    expect(sessionListItemSchema.safeParse({ ...item, ownerId: item.id }).success).toBe(false);
    expect(sessionListItemSchema.safeParse({ ...item, settings: {} }).success).toBe(false);
    expect(sessionListItemSchema.safeParse({ ...item, joinCode: '4829' }).success).toBe(false);
    expect(sessionListItemSchema.safeParse({ ...item, joinedCount: -1 }).success).toBe(false);
    expect(sessionListItemSchema.safeParse({ ...item, state: 'done' }).success).toBe(false);
  });
});

describe('sessionListSchema', () => {
  it('holds the sessions and the server time', () => {
    const list = { sessions: [item], serverNow: 1_765_000_000_000 };
    expect(sessionListSchema.parse(list)).toEqual(list);
    expect(sessionListSchema.parse({ sessions: [], serverNow: 0 })).toEqual({
      sessions: [],
      serverNow: 0,
    });
  });

  it('refuses anything else', () => {
    expect(sessionListSchema.safeParse({ sessions: [item] }).success).toBe(false);
    expect(sessionListSchema.safeParse({ sessions: [], serverNow: 1, total: 1 }).success).toBe(
      false,
    );
  });
});
