// @vitest-environment jsdom
import {
  DEFAULT_DELIVERY,
  type ExamDetailDTO,
  type PublishExamInput,
  type PublishResult,
} from '@gradify/shared';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { expectAccessible } from '@/test/axe';
import { errorResponse, EXAM_DETAIL, examWith, jsonResponse, MCQ } from '@/test/fixtures';
import { renderWithQuery, stubApi } from '@/test/render';
import { PublishScreen } from './PublishScreen';

const toast = vi.hoisted(() => ({ error: vi.fn() }));
vi.mock('sonner', () => ({ toast }));

// Each test drives the whole screen, which takes over 5 s when every suite runs at once.
vi.setConfig({ testTimeout: 15_000 });

afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

const PATH = `/api/exams/${EXAM_DETAIL.id}`;
const YEAR = new Date().getFullYear() + 1;
const { mode: _mode, ...CHOICES } = DEFAULT_DELIVERY;

/** What the API answers to a publish request. */
const published = (body: unknown) => {
  const input = body as PublishExamInput;
  const isScheduled = input.mode === 'scheduled';
  const result: PublishResult = {
    session: {
      id: '0193b3c4-5d6e-7f80-8a9b-0000000000a1',
      examId: EXAM_DETAIL.id,
      versionNo: 1,
      mode: input.mode,
      state: isScheduled ? 'scheduled' : 'lobby',
      joinCode: '482913',
      opensAt: isScheduled ? input.opensAt : null,
      closesAt: isScheduled ? input.closesAt : null,
      timeLimitSec: input.timeLimitSec,
      maxStudents: 150,
      settings: {
        ...input.settings,
        autoSubmitAtZero: true,
        oneMinuteSound: true,
        showScoreAfterSubmit: true,
        graceSec: 5,
      },
      createdAt: '2026-12-10T09:00:00.000Z',
    },
    joinUrl: 'https://exams.example/j/482913',
    qrSvg: '<svg xmlns="http://www.w3.org/2000/svg"/>',
  };
  return jsonResponse(201, result);
};

async function openPublish(
  changes: Partial<ExamDetailDTO> = {},
  answers: Parameters<typeof stubApi>[0] = {},
) {
  const { sent, bodyOf } = stubApi({
    [`GET ${PATH}`]: () => jsonResponse(200, { ...EXAM_DETAIL, ...changes }),
    [`POST ${PATH}/publish`]: published,
    ...answers,
  });
  // Before render: user-event puts its own clipboard in place.
  const ue = userEvent.setup();
  const view = renderWithQuery(<PublishScreen examId={EXAM_DETAIL.id} />);
  await screen.findByRole('heading', { name: 'Review and publish' });
  return { ...view, ue, sent, bodyOf };
}

const publishButton = () => screen.getByRole<HTMLButtonElement>('button', { name: 'Publish exam' });
const review = () => screen.getByRole('region', { name: 'Review and publish' }).textContent;
const setDate = (label: string, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } });

describe('PublishScreen', () => {
  it('starts from the delivery settings and reviews the exam', async () => {
    const { container } = await openPublish();

    expect(screen.getByText('Exams / Data Structures quiz')).toBeDefined();
    expect(screen.getByRole('link', { name: 'Back to questions' }).getAttribute('href')).toBe(
      `/exams/${EXAM_DETAIL.id}/edit`,
    );
    expect(screen.getByRole<HTMLInputElement>('radio', { name: 'Live in class' }).checked).toBe(
      true,
    );
    expect(screen.queryByLabelText('Opens')).toBeNull();
    expect(screen.getByRole<HTMLInputElement>('textbox', { name: 'Time limit' }).value).toBe('15');
    const autoSubmit = screen.getByRole<HTMLButtonElement>('switch', {
      name: 'Auto-submit when time runs out',
    });
    expect(autoSubmit.disabled).toBe(true);
    expect(autoSubmit.getAttribute('aria-checked')).toBe('true');
    expect(review()).toContain('Data Structures quiz · 3 questions · 4 points');
    expect(review()).toContain('Every question has a correct answer');
    expect(review()).toContain('Time limit set');
    expect(screen.getByText('The most students who can join one session')).toBeDefined();
    expect(container.textContent).not.toContain('Free plan');
    expect(screen.queryByRole('note')).toBeNull();
    await expectAccessible(container);
  });

  it('publishes a scheduled exam and shows the code, the link and the QR code', async () => {
    const { ue, bodyOf, container } = await openPublish();
    await ue.click(screen.getByRole('radio', { name: 'Scheduled (homework or exam window)' }));
    expect(review()).toContain('Choose when the exam opens.');
    setDate('Opens', `${YEAR}-03-12T09:00`);
    setDate('Closes', `${YEAR}-03-12T11:00`);
    await waitFor(() => expect(review()).toContain('Schedule and time limit set'));
    const time = screen.getByRole('textbox', { name: 'Time limit' });
    await ue.clear(time);
    await ue.type(time, '90');
    await ue.click(screen.getByRole('switch', { name: 'Shuffle answer options' }));
    await ue.click(screen.getByRole('radio', { name: 'Strict' }));
    await ue.type(
      screen.getByRole('textbox', { name: 'Auto-submit after this many violations' }),
      '3',
    );
    await expectAccessible(container);
    await ue.click(publishButton());

    const card = await screen.findByRole('region', { name: 'Published' });
    expect(bodyOf(`POST ${PATH}/publish`)).toEqual({
      mode: 'scheduled',
      opensAt: new Date(YEAR, 2, 12, 9).toISOString(),
      closesAt: new Date(YEAR, 2, 12, 11).toISOString(),
      timeLimitSec: 5_400,
      settings: {
        ...CHOICES,
        shuffleOptions: false,
        monitoring: 'strict',
        strictAutoSubmitAfter: 3,
      },
    });
    expect(document.activeElement).toBe(card);
    expect(card.textContent).toMatch(/Opens .*12 Mar.*, 09:00/);
    expect(card.textContent).toContain('482 913');
    expect(card.textContent).toContain('exams.example/j/482913');
    expect(
      within(card).getByRole('img', { name: 'QR code of the exam link' }).getAttribute('src'),
    ).toContain('data:image/svg+xml,%3Csvg');
    expect(within(card).getByRole('link', { name: 'Go to sessions' }).getAttribute('href')).toBe(
      '/sessions',
    );
    expect(screen.queryByRole('button', { name: 'Publish exam' })).toBeNull();
    expect(screen.getByRole('textbox', { name: 'Time limit' }).matches(':disabled')).toBe(true);
    await expectAccessible(container);

    await ue.click(within(card).getByRole('button', { name: 'Copy' }));
    expect(await within(card).findByRole('button', { name: 'Copied' })).toBeDefined();
    expect(await navigator.clipboard.readText()).toBe('https://exams.example/j/482913');
  });

  it('publishes a live exam without dates', async () => {
    const { ue, bodyOf } = await openPublish();
    await ue.click(publishButton());

    const card = await screen.findByRole('region', { name: 'Published' });
    expect(card.textContent).toContain('Students can join now and wait for you to start');
    expect(bodyOf(`POST ${PATH}/publish`)).toEqual({
      mode: 'live',
      timeLimitSec: 900,
      settings: CHOICES,
    });
  });

  it('asks for the schedule and the time limit before sending anything', async () => {
    const { ue, sent, container } = await openPublish({
      delivery: { ...DEFAULT_DELIVERY, mode: 'scheduled' },
    });
    await ue.clear(screen.getByRole('textbox', { name: 'Time limit' }));
    await ue.click(publishButton());

    await waitFor(() =>
      expect(screen.getByLabelText('Opens').getAttribute('aria-invalid')).toBe('true'),
    );
    expect(document.activeElement).toBe(screen.getByLabelText('Opens'));
    expect(screen.getByText('Choose when the exam closes.')).toBeDefined();
    expect(screen.getByText('Set a time limit between 1 minute and 8 hours.')).toBeDefined();
    expect(sent.map(({ route }) => route)).toEqual([`GET ${PATH}`]);
    await expectAccessible(container);
  });

  it('describes every monitoring level', async () => {
    await openPublish();
    const description = (name: string) => {
      const id = screen.getByRole('radio', { name }).getAttribute('aria-describedby');
      return document.getElementById(id ?? '')?.textContent;
    };
    expect(description('Off')).toBe('Nothing is recorded.');
    expect(description('Standard')).toBe(
      'Records tab changes and extra devices, and blocks copy and paste.',
    );
    expect(description('Strict')).toBe('Standard, plus full screen and one device at a time.');
  });

  it('forgets the number of violations when monitoring is no longer strict', async () => {
    const { ue, bodyOf } = await openPublish({
      delivery: { ...DEFAULT_DELIVERY, monitoring: 'strict', strictAutoSubmitAfter: 3 },
    });
    const field = screen.getByRole('textbox', { name: 'Auto-submit after this many violations' });
    await ue.type(field, 'x');
    await ue.click(screen.getByRole('radio', { name: 'Off' }));
    await ue.click(publishButton());

    await screen.findByRole('region', { name: 'Published' });
    expect(bodyOf(`POST ${PATH}/publish`)).toMatchObject({
      settings: { monitoring: 'off', strictAutoSubmitAfter: null },
    });
  });

  it('does not publish when Enter is pressed in a field', async () => {
    const { ue, sent } = await openPublish();
    await ue.type(screen.getByRole('textbox', { name: 'Time limit' }), '{Enter}');
    expect(sent.map(({ route }) => route)).toEqual([`GET ${PATH}`]);
  });

  it('can’t publish an exam with problems', async () => {
    const twins = MCQ.type === 'mcq' ? MCQ.options.map((option) => ({ ...option, text: 'A' })) : [];
    await openPublish({ questions: [{ ...MCQ, options: twins } as typeof MCQ] });

    expect(review()).toContain('To fix: Question 1 has two identical options');
    expect(publishButton().disabled).toBe(true);
  });

  it.each([
    [
      'scheduled',
      { opensAt: `${YEAR}-03-12T09:00:00.000Z`, closesAt: `${YEAR}-03-12T11:00:00.000Z` },
      /This exam is already scheduled\. It opens .*12 Mar.* · code 482 913/,
    ],
    ['live', { state: 'lobby' }, /This exam is live now · code 482 913/],
  ] as const)('says so when the exam is already %s', async (status, session, text) => {
    const { ue } = await openPublish({
      status,
      session: examWith({}, session).session,
    });

    const note = screen.getByRole('note').textContent;
    expect(note).toMatch(text);
    expect(note).toContain('Publishing again creates a separate session with a new code.');
    await ue.click(publishButton());
    await screen.findByRole('region', { name: 'Published' });
    expect(screen.queryByRole('note')).toBeNull();
  });

  it('shows what is wrong when the exam was changed in another tab', async () => {
    let questions = EXAM_DETAIL.questions;
    const { ue } = await openPublish(
      {},
      {
        [`GET ${PATH}`]: () => jsonResponse(200, { ...EXAM_DETAIL, questions }),
        [`POST ${PATH}/publish`]: () => {
          questions = [{ ...MCQ, correct: null } as typeof MCQ];
          return errorResponse(422, 'EXAM_INVALID', 'This exam isn’t ready.', { issues: [] });
        },
      },
    );
    await ue.click(publishButton());

    expect((await screen.findByRole('alert')).textContent).toContain('This exam isn’t ready.');
    await waitFor(() => expect(review()).toContain('1 question needs an answer key'));
    expect(publishButton().disabled).toBe(true);
  });

  it('puts the API’s validation errors on the fields', async () => {
    const message = 'Choose a closing time that hasn’t passed yet.';
    const { ue } = await openPublish(
      { delivery: { ...DEFAULT_DELIVERY, mode: 'scheduled' } },
      {
        [`POST ${PATH}/publish`]: () =>
          errorResponse(400, 'VALIDATION_ERROR', 'msg', [{ path: 'closesAt', message }]),
      },
    );
    setDate('Opens', `${YEAR}-03-12T09:00`);
    setDate('Closes', `${YEAR}-03-12T11:00`);
    await ue.click(publishButton());

    expect(await screen.findByText(message)).toBeDefined();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('can load again after a failure', async () => {
    let isDown = true;
    stubApi({
      [`GET ${PATH}`]: () =>
        isDown ? errorResponse(500, 'INTERNAL_ERROR', 'Oops.') : jsonResponse(200, EXAM_DETAIL),
    });
    const { container } = renderWithQuery(<PublishScreen examId={EXAM_DETAIL.id} />);
    expect(await screen.findByText('Oops.')).toBeDefined();
    await expectAccessible(container);
    isDown = false;
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByRole('heading', { name: 'Review and publish' })).toBeDefined();
  });
});
