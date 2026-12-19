import { describe, expect, it } from 'vitest';
import { DEFAULT_DELIVERY } from './exam';
import { publishExamSchema, publishResultSchema, sessionSettingsSchema } from './session';

const { mode: _mode, ...choices } = DEFAULT_DELIVERY;
const live = { mode: 'live', timeLimitSec: 900, settings: choices };
const scheduled = {
  ...live,
  mode: 'scheduled',
  opensAt: '2026-12-18T09:00:00.000Z',
  closesAt: '2026-12-18T11:00:00.000Z',
};

describe('publishExamSchema', () => {
  it('accepts a live and a scheduled exam', () => {
    expect(publishExamSchema.parse(live)).toEqual(live);
    expect(publishExamSchema.parse(scheduled)).toEqual(scheduled);
  });

  it.each([
    ['a live exam with a window', { ...scheduled, mode: 'live' }],
    ['a scheduled exam without a window', { ...live, mode: 'scheduled' }],
    ['no mode', { ...live, mode: undefined }],
    ['a date without a time zone', { ...scheduled, opensAt: '2026-12-18T09:00' }],
    ['a time limit under a minute', { ...live, timeLimitSec: 59 }],
    ['a time limit over 8 hours', { ...live, timeLimitSec: 28_801 }],
    ['an unknown key', { ...live, maxStudents: 5_000 }],
    ['a setting that is not a choice', { ...live, settings: { ...choices, graceSec: 900 } }],
    ['a missing setting', { ...live, settings: { monitoring: 'off' } }],
    ['no violations', { ...live, settings: { ...choices, strictAutoSubmitAfter: 0 } }],
  ])('refuses %s', (_label, input) => {
    expect(publishExamSchema.safeParse(input).success).toBe(false);
  });

  it.each(['2026-12-18T09:00:00.000Z', '2026-12-18T08:59:00.000Z'])(
    'refuses to close at %s, when it opens at 09:00',
    (closesAt) => {
      const result = publishExamSchema.safeParse({ ...scheduled, closesAt });
      expect(result.error?.issues).toMatchObject([
        { path: ['closesAt'], message: 'Choose a closing time after the opening time.' },
      ]);
    },
  );
});

describe('sessionSettingsSchema', () => {
  const settings = {
    ...choices,
    autoSubmitAtZero: true,
    oneMinuteSound: true,
    showScoreAfterSubmit: true,
    graceSec: 5,
  };

  it('accepts what a session stores', () => {
    expect(sessionSettingsSchema.parse(settings)).toEqual(settings);
  });

  it.each([{ autoSubmitAtZero: false }, { showScoreAfterSubmit: false }, { graceSec: 31 }])(
    'refuses %j',
    (changes) => {
      expect(sessionSettingsSchema.safeParse({ ...settings, ...changes }).success).toBe(false);
    },
  );
});

describe('publishResultSchema', () => {
  it('refuses private columns', () => {
    const result = publishResultSchema.safeParse({
      session: { ownerId: 'x' },
      joinUrl: 'https://example.com/j/482913',
      qrSvg: '<svg/>',
    });
    expect(result.error?.issues).toContainEqual(
      expect.objectContaining({ code: 'unrecognized_keys', keys: ['ownerId'] }),
    );
  });
});
