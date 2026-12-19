import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { EXAM_DETAIL } from '@/test/fixtures';
import { publishFormOf, publishFormSchema, timingProblem } from './publishForm';

beforeEach(() => void vi.useFakeTimers({ now: new Date(2026, 11, 10, 9, 0) }));
afterEach(() => void vi.useRealTimers());

const FORM = publishFormOf(EXAM_DETAIL);
const SCHEDULED = {
  ...FORM,
  mode: 'scheduled' as const,
  opensAt: '2026-12-12T09:00',
  closesAt: '2026-12-12T11:00',
};
const messagesOf = (form: unknown) =>
  publishFormSchema
    .safeParse(form)
    .error?.issues.map(({ path, message }) => [path.join('.'), message]);

describe('publishFormOf', () => {
  it('starts from the delivery settings and the exam’s time limit', () => {
    const delivery = {
      mode: 'scheduled',
      shuffleQuestions: false,
      shuffleOptions: true,
      allowLateJoin: false,
      monitoring: 'strict',
      strictAutoSubmitAfter: 3,
    } as const;
    expect(publishFormOf({ ...EXAM_DETAIL, timeLimitSec: 5_400, delivery })).toEqual({
      mode: 'scheduled',
      opensAt: '',
      closesAt: '',
      timeLimitSec: '90',
      settings: {
        shuffleQuestions: false,
        shuffleOptions: true,
        allowLateJoin: false,
        monitoring: 'strict',
        strictAutoSubmitAfter: '3',
      },
    });
  });
});

describe('publishFormSchema', () => {
  it('sends local times as UTC', () => {
    expect(publishFormSchema.parse(SCHEDULED)).toEqual({
      mode: 'scheduled',
      opensAt: new Date(2026, 11, 12, 9, 0).toISOString(),
      closesAt: new Date(2026, 11, 12, 11, 0).toISOString(),
      timeLimitSec: 900,
      settings: { ...FORM.settings, strictAutoSubmitAfter: null },
    });
  });

  it('sends no dates for a live exam', () => {
    expect(publishFormSchema.parse({ ...SCHEDULED, mode: 'live' })).toEqual({
      mode: 'live',
      timeLimitSec: 900,
      settings: { ...FORM.settings, strictAutoSubmitAfter: null },
    });
  });

  it.each([
    [{ opensAt: '' }, 'opensAt', 'Choose when the exam opens.'],
    [{ closesAt: '' }, 'closesAt', 'Choose when the exam closes.'],
    [{ closesAt: SCHEDULED.opensAt }, 'closesAt', 'Choose a closing time after the opening time.'],
    [
      { opensAt: '2026-12-09T09:00', closesAt: '2026-12-09T11:00' },
      'closesAt',
      'Choose a closing time that hasn’t passed yet.',
    ],
    [{ timeLimitSec: '' }, 'timeLimitSec', 'Set a time limit between 1 minute and 8 hours.'],
    [{ timeLimitSec: '1.5' }, 'timeLimitSec', 'Set a time limit between 1 minute and 8 hours.'],
    [
      { settings: { ...FORM.settings, strictAutoSubmitAfter: '0' } },
      'settings.strictAutoSubmitAfter',
      'Use a whole number from 1 to 50, or leave it empty.',
    ],
  ])('refuses %j', (changes, path, message) => {
    expect(messagesOf({ ...SCHEDULED, ...changes })).toEqual([[path, message]]);
  });
});

describe('timingProblem', () => {
  it('is about the schedule and the time limit only', () => {
    expect(timingProblem(SCHEDULED)).toBeNull();
    expect(timingProblem({ ...SCHEDULED, opensAt: '' })).toBe('Choose when the exam opens.');
    const settings = { ...FORM.settings, strictAutoSubmitAfter: 'x' };
    expect(timingProblem({ ...SCHEDULED, settings })).toBeNull();
  });
});
