// @vitest-environment jsdom
import type { StudentSessionInfo } from '@gradify/shared';
import { render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { markDropped, saveResult } from '@/features/exam/storage';
import { clearStudentTokens, saveJoinedName, saveSessionInfo } from '@/features/join/studentApi';
import { expectAccessible } from '@/test/axe';
import { errorResponse, jsonResponse } from '@/test/fixtures';
import { stubApi } from '@/test/render';
import { DoneCard, DoneScreen } from './DoneScreen';

const replace = vi.hoisted(() => vi.fn());
vi.mock('next/navigation', () => ({ useRouter: () => ({ replace, push: vi.fn() }) }));

const CODE = '482913';
const INFO: StudentSessionInfo = {
  sessionId: '0193b3c4-5d6e-7f80-8a9b-0000000000a1',
  joinCode: CODE,
  mode: 'scheduled',
  state: 'open',
  examTitle: 'Data Structures, Quiz 3',
  teacherName: 'Dr. A. Ndiaye',
  questionCount: 15,
  timeLimitSec: 900,
  opensAt: null,
  closesAt: null,
  instructions: null,
  monitoring: 'off',
};
const ATTEMPT_ID = '0193b3c4-5d6e-7f80-8a9b-0000000000d1';
const RESULT_ROUTE = 'GET /api/student/attempt/result';
const result = (changes = {}) => ({
  attemptId: ATTEMPT_ID,
  reason: 'student' as const,
  score: 12,
  maxScore: 15,
  percent: 80,
  ...changes,
});

function joined(name: string | null = 'Aminata') {
  saveSessionInfo(CODE, INFO);
  sessionStorage.setItem(`gr_st_${INFO.sessionId}`, 'student-jwt');
  if (name) saveJoinedName(CODE, name);
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
  sessionStorage.clear();
  clearStudentTokens();
});

describe('DoneCard', () => {
  it('shows Submitting… while the result is on its way', async () => {
    const { container } = render(<DoneCard data={null} />);
    const status = screen.getByRole('status');
    expect(status.textContent).toContain('Submitting your answers…');
    expect(status.textContent).toContain('Please keep this tab open for a moment.');
    expect(screen.queryByText('YOUR SCORE')).toBeNull();
    await expectAccessible(container);
  });
});

describe('DoneScreen', () => {
  it('shows Submitted with the score from this tab, without asking the API', async () => {
    joined();
    saveResult(INFO.sessionId, result());
    const api = stubApi({});
    const { container } = render(<DoneScreen code={CODE} />);

    const heading = await screen.findByRole('heading', {
      level: 1,
      name: 'Submitted. Well done, Aminata!',
    });
    await waitFor(() => expect(document.activeElement).toBe(heading));
    expect(screen.getByText('Data Structures, Quiz 3 · Dr. A. Ndiaye')).toBeDefined();
    expect(screen.getByText('YOUR SCORE')).toBeDefined();
    expect(screen.getByText('12 / 15 · 80%')).toBeDefined();
    expect(screen.getByText('/ 15')).toBeDefined();
    expect(screen.getByText('80%')).toBeDefined();
    expect(
      screen.getByText(
        'Your teacher will share the answers and feedback. You can close this tab now.',
      ),
    ).toBeDefined();
    expect(screen.queryByText('Time’s up')).toBeNull();
    expect(screen.queryByText(/not saved/)).toBeNull();
    expect(api.sent).toHaveLength(0);
    await expectAccessible(container);
  });

  it('shows Time’s up with the score, and the dropped answers line', async () => {
    joined();
    saveResult(INFO.sessionId, result({ reason: 'time_up', score: 11, percent: 73 }));
    markDropped(ATTEMPT_ID);
    stubApi({});
    const { container } = render(<DoneScreen code={CODE} />);

    expect(await screen.findByRole('heading', { level: 1, name: 'Time’s up' })).toBeDefined();
    expect(
      screen.getByText('Your answers were submitted automatically when the timer reached zero.'),
    ).toBeDefined();
    expect(screen.queryByText(/Well done/)).toBeNull();
    expect(screen.queryByText('Data Structures, Quiz 3 · Dr. A. Ndiaye')).toBeNull();
    expect(screen.getByText('11 / 15 · 73%')).toBeDefined();
    expect(
      screen.getByText(
        'Some answers were not saved because the connection was lost after time ran out.',
      ),
    ).toBeDefined();
    await expectAccessible(container);
  });

  it('explains a submit after too many violations, with the score', async () => {
    joined();
    saveResult(INFO.sessionId, result({ reason: 'violations' }));
    stubApi({});
    const { container } = render(<DoneScreen code={CODE} />);

    expect(
      await screen.findByRole('heading', { level: 1, name: 'Your exam was submitted' }),
    ).toBeDefined();
    expect(
      screen.getByText('It was submitted automatically because you left the exam too many times.'),
    ).toBeDefined();
    expect(screen.queryByText(/Well done/)).toBeNull();
    expect(screen.getByText('12 / 15 · 80%')).toBeDefined();
    await expectAccessible(container);
  });

  it('loads the result in a new tab and renders the score only', async () => {
    joined(null);
    const api = stubApi({
      [RESULT_ROUTE]: () => jsonResponse(200, result({ score: 12.5, percent: 83 })),
    });
    const { container } = render(<DoneScreen code={CODE} />);

    expect(screen.getByRole('status').textContent).toContain('Submitting your answers…');
    expect(
      await screen.findByRole('heading', { level: 1, name: 'Submitted. Well done!' }),
    ).toBeDefined();
    expect(screen.getByText('12.5 / 15 · 83%')).toBeDefined();
    expect(api.sent.map(({ route }) => route)).toEqual([RESULT_ROUTE]);
    // Score only: no questions, answers or explanations.
    expect(container.querySelectorAll('input, ol, ul, table')).toHaveLength(0);
    expect(container.textContent).not.toMatch(/correct|answer key|explanation|question/i);
    expect(sessionStorage.getItem(`gr_rs_${INFO.sessionId}`)).toContain('12.5');
  });

  it('goes back to the exam when the attempt is not submitted yet', async () => {
    joined();
    stubApi({ [RESULT_ROUTE]: () => errorResponse(409, 'ATTEMPT_IN_PROGRESS') });
    render(<DoneScreen code={CODE} />);
    await vi.waitFor(() => expect(replace).toHaveBeenCalledWith(`/exam/${CODE}`));
  });

  it('asks to join again without a session in this tab', async () => {
    stubApi({ 'POST /api/student/lookup': () => errorResponse(404, 'CODE_NOT_FOUND') });
    const { container } = render(<DoneScreen code={CODE} />);
    expect(await screen.findByRole('heading', { name: 'Join the exam again' })).toBeDefined();
    expect(screen.getByRole('link', { name: 'Join again' }).getAttribute('href')).toBe(
      `/j/${CODE}`,
    );
    await expectAccessible(container);
  });

  it('offers Try again when the API cannot be reached', async () => {
    joined();
    stubApi({});
    render(<DoneScreen code={CODE} />);
    expect(
      await screen.findByRole('heading', { name: 'We couldn’t load your exam' }),
    ).toBeDefined();
    expect(screen.getByRole('button', { name: 'Try again' })).toBeDefined();
  });
});
