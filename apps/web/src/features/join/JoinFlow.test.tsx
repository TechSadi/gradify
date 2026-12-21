// @vitest-environment jsdom
import type { StudentSessionInfo } from '@gradify/shared';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { expectAccessible } from '@/test/axe';
import { errorResponse, jsonResponse } from '@/test/fixtures';
import { stubApi } from '@/test/render';
import { formatOpensAt } from './JoinErrorCard';
import { JoinFlow } from './JoinFlow';
import { Lobby } from './Lobby';
import { clearStudentTokens, getJoinedName, getStudentToken, readSessionInfo } from './studentApi';

const push = vi.fn();
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push, replace: vi.fn() }),
}));

const LOOKUP = 'POST /api/student/lookup';
const JOIN = 'POST /api/student/join';

const INFO: StudentSessionInfo = {
  sessionId: '0193b3c4-5d6e-7f80-8a9b-0000000000a1',
  joinCode: '482913',
  mode: 'live',
  state: 'lobby',
  examTitle: 'Data Structures — Quiz 3',
  teacherName: 'Dr. A. Ndiaye',
  questionCount: 15,
  timeLimitSec: 900,
  instructions: null,
  monitoring: 'standard',
  opensAt: null,
  closesAt: null,
};

const JOINED = {
  participant: { id: '0193b3c4-5d6e-7f80-8a9b-0000000000c1', name: 'Aminata Ndiaye' },
  session: INFO,
  accessToken: 'student-jwt',
};

afterEach(() => {
  vi.unstubAllGlobals();
  push.mockReset();
  sessionStorage.clear();
  clearStudentTokens();
});

const user = () => userEvent.setup({ delay: null });

async function enterCode(code = '482 913') {
  const u = user();
  await u.type(screen.getByLabelText('Exam code'), code);
  await u.click(screen.getByRole('button', { name: 'Next' }));
  return u;
}

describe('JoinFlow, code step', () => {
  it('matches the mockup and is accessible', async () => {
    const { container } = render(<JoinFlow />);
    expect(screen.getByRole('heading', { level: 1, name: 'Student' })).toBeDefined();
    expect(screen.getByText('Enter the exam code your teacher gave you.')).toBeDefined();
    expect(screen.getByText('Step 1 of 3')).toBeDefined();
    const input = screen.getByLabelText('Exam code');
    expect(input.getAttribute('placeholder')).toBe('Exam code, e.g. 482 913');
    expect(input.getAttribute('inputmode')).toBe('numeric');
    expect(input.getAttribute('autocomplete')).toBe('off');
    expect(
      screen.getByText('No account needed. Your teacher may monitor this exam.'),
    ).toBeDefined();
    await expectAccessible(container);
  });

  it('explains a code that is not 6 digits without calling the API', async () => {
    const api = stubApi({});
    render(<JoinFlow />);
    await enterCode('4829');

    const input = screen.getByLabelText('Exam code');
    expect(screen.getByText('Codes are 6 digits, like 482 913.').id).toBe('jcode-error');
    expect(input.getAttribute('aria-invalid')).toBe('true');
    expect(input.getAttribute('aria-describedby')).toBe('jcode-error');
    expect(document.activeElement).toBe(input);
    expect(api.sent).toEqual([]);
  });

  it('looks the code up and shows "Exam found" with the name step', async () => {
    const api = stubApi({ [LOOKUP]: () => jsonResponse(200, INFO) });
    const { container } = render(<JoinFlow />);
    await enterCode('482 913');

    const heading = await screen.findByRole('heading', {
      level: 1,
      name: 'Data Structures — Quiz 3',
    });
    expect(api.bodyOf(LOOKUP)).toEqual({ code: '482913' });
    expect(screen.getByText('EXAM FOUND')).toBeDefined();
    expect(screen.getByText('Dr. A. Ndiaye · 15 questions · 15 minutes')).toBeDefined();
    expect(screen.getByText('Step 2 of 3')).toBeDefined();
    expect(screen.getByLabelText('Your full name').getAttribute('placeholder')).toBe(
      'As your teacher knows you',
    );
    await waitFor(() => expect(document.activeElement).toBe(heading));
    await expectAccessible(container);
  });

  it('goes back to the code step with the code kept', async () => {
    stubApi({ [LOOKUP]: () => jsonResponse(200, INFO) });
    render(<JoinFlow />);
    const u = await enterCode();
    await u.click(await screen.findByRole('button', { name: 'Back' }));

    expect(screen.getByLabelText('Exam code')).toHaveProperty('value', '482 913');
    await waitFor(() =>
      expect(document.activeElement).toBe(screen.getByRole('heading', { name: 'Student' })),
    );
  });

  it('pre-fills the code from /j/[code] and jumps to the name step', async () => {
    const api = stubApi({ [LOOKUP]: () => jsonResponse(200, INFO) });
    render(<JoinFlow initialCode="482913" />);

    expect(await screen.findByText('EXAM FOUND')).toBeDefined();
    expect(api.sent).toEqual([{ route: LOOKUP, body: { code: '482913' } }]);
  });

  it('leaves a link with a short code on the code step, filled in', () => {
    const api = stubApi({});
    render(<JoinFlow initialCode="4829" />);
    expect(screen.getByLabelText('Exam code')).toHaveProperty('value', '4829');
    expect(api.sent).toEqual([]);
  });

  it('shows a rate limit in an alert with when to try again', async () => {
    stubApi({
      [LOOKUP]: () =>
        new Response(
          JSON.stringify({
            error: {
              code: 'RATE_LIMITED',
              message: 'Too many requests. Wait a moment and try again.',
            },
          }),
          { status: 429, headers: { 'Content-Type': 'application/json', 'Retry-After': '30' } },
        ),
    });
    const { container } = render(<JoinFlow />);
    await enterCode();

    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toBe(
      'Too many requests. Wait a moment and try again. Try again in 30 seconds.',
    );
    await waitFor(() => expect(document.activeElement).toBe(alert));
    expect(screen.getByLabelText('Exam code')).toBeDefined();
    await expectAccessible(container);
  });
});

describe('JoinFlow, error states', () => {
  it('Wrong code: "Try another code" clears the code', async () => {
    stubApi({ [LOOKUP]: () => errorResponse(404, 'CODE_NOT_FOUND') });
    const { container } = render(<JoinFlow />);
    const u = await enterCode();

    const heading = await screen.findByRole('heading', { name: 'We couldn’t find that exam' });
    expect(
      screen.getByText(
        'Check the code with your teacher and try again. Codes are 6 digits, like 482 913.',
      ),
    ).toBeDefined();
    expect(screen.getByRole('link', { name: 'Go to homepage' }).getAttribute('href')).toBe('/');
    await waitFor(() => expect(document.activeElement).toBe(heading));
    await expectAccessible(container);

    await u.click(screen.getByRole('button', { name: 'Try another code' }));
    expect(screen.getByLabelText('Exam code')).toHaveProperty('value', '');
  });

  it('Not open yet: names the exam and when it opens, in local time', async () => {
    const opensAt = '2026-12-12T09:00:00.000Z';
    stubApi({
      [LOOKUP]: () =>
        errorResponse(409, 'EXAM_NOT_OPEN', 'msg', { opensAt, examTitle: 'Calculus II, Midterm' }),
    });
    render(<JoinFlow />);
    const u = await enterCode();

    expect(
      await screen.findByRole('heading', { name: 'This exam hasn’t opened yet' }),
    ).toBeDefined();
    expect(
      screen.getByText(
        `Calculus II, Midterm opens on ${formatOpensAt(opensAt)}. Come back then with the same code.`,
      ),
    ).toBeDefined();
    await u.click(screen.getByRole('button', { name: 'OK' }));
    expect(screen.getByLabelText('Exam code')).toHaveProperty('value', '482 913');
  });

  it('formats the opening time as the mockup does', () => {
    const local = new Date(2026, 11, 12, 9, 0).toISOString();
    expect(formatOpensAt(local)).toBe('Saturday 12 December at 09:00');
  });

  it('Closed: "Join a different exam"', async () => {
    stubApi({ [LOOKUP]: () => errorResponse(409, 'EXAM_CLOSED') });
    render(<JoinFlow />);
    const u = await enterCode();

    expect(await screen.findByRole('heading', { name: 'This exam is closed' })).toBeDefined();
    expect(
      screen.getByText(
        'The exam window has ended, so new answers can’t be submitted. Contact your teacher if you think this is a mistake.',
      ),
    ).toBeDefined();
    await u.click(screen.getByRole('button', { name: 'Join a different exam' }));
    expect(screen.getByLabelText('Exam code')).toHaveProperty('value', '');
  });

  it('Late joining off: "Join a different exam"', async () => {
    stubApi({ [LOOKUP]: () => errorResponse(409, 'LATE_JOIN_OFF') });
    const { container } = render(<JoinFlow />);
    const u = await enterCode();

    const heading = await screen.findByRole('heading', { name: 'This exam has already started' });
    expect(
      screen.getByText(
        'Your teacher turned off joining late, so you can’t join this exam now. Talk to your teacher if you think this is a mistake.',
      ),
    ).toBeDefined();
    expect(container.querySelector('.lucide-lock')).not.toBeNull();
    await waitFor(() => expect(document.activeElement).toBe(heading));
    await expectAccessible(container);

    await u.click(screen.getByRole('button', { name: 'Join a different exam' }));
    expect(screen.getByLabelText('Exam code')).toHaveProperty('value', '');
  });

  it('shows the late joining card when the exam starts between lookup and join', async () => {
    stubApi({
      [LOOKUP]: () => jsonResponse(200, INFO),
      [JOIN]: () => errorResponse(409, 'LATE_JOIN_OFF'),
    });
    render(<JoinFlow />);
    const u = await enterCode();
    await u.type(await screen.findByLabelText('Your full name'), 'Aminata Ndiaye');
    await u.click(screen.getByRole('button', { name: 'Join exam' }));

    expect(
      await screen.findByRole('heading', { name: 'This exam has already started' }),
    ).toBeDefined();
    expect(push).not.toHaveBeenCalled();
  });

  it('Full (150): "Try again" looks the code up again', async () => {
    let calls = 0;
    stubApi({
      [LOOKUP]: () =>
        ++calls === 1 ? errorResponse(409, 'SESSION_FULL') : jsonResponse(200, INFO),
    });
    render(<JoinFlow />);
    const u = await enterCode();

    expect(await screen.findByRole('heading', { name: 'This session is full' })).toBeDefined();
    expect(
      screen.getByText(
        'The exam has reached its limit of 150 students. Ask your teacher to open another session.',
      ),
    ).toBeDefined();
    await u.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('EXAM FOUND')).toBeDefined();
    expect(calls).toBe(2);
  });

  it('shows the full card when the session fills between lookup and join', async () => {
    stubApi({
      [LOOKUP]: () => jsonResponse(200, INFO),
      [JOIN]: () => errorResponse(409, 'SESSION_FULL'),
    });
    render(<JoinFlow />);
    const u = await enterCode();
    await u.type(await screen.findByLabelText('Your full name'), 'Aminata Ndiaye');
    await u.click(screen.getByRole('button', { name: 'Join exam' }));

    expect(await screen.findByRole('heading', { name: 'This session is full' })).toBeDefined();
    expect(push).not.toHaveBeenCalled();
  });
});

describe('JoinFlow, name step', () => {
  async function toNameStep() {
    const u = await enterCode();
    await screen.findByText('EXAM FOUND');
    return u;
  }

  it('joins, keeps the student token and opens the lobby of a live session', async () => {
    const api = stubApi({
      [LOOKUP]: () => jsonResponse(200, INFO),
      [JOIN]: () => jsonResponse(201, JOINED),
    });
    render(<JoinFlow />);
    const u = await toNameStep();
    await u.type(screen.getByLabelText('Your full name'), '  Aminata   Ndiaye ');
    await u.click(screen.getByRole('button', { name: 'Join exam' }));

    await waitFor(() => expect(push).toHaveBeenCalledWith('/exam/482913/lobby'));
    expect(api.bodyOf(JOIN)).toEqual({ code: '482913', name: 'Aminata Ndiaye' });
    expect(getStudentToken(INFO.sessionId)).toBe('student-jwt');
    expect(sessionStorage.getItem(`gr_st_${INFO.sessionId}`)).toBe('student-jwt');
    expect(getJoinedName('482913')).toBe('Aminata Ndiaye');
  });

  it('opens the exam itself for a scheduled session', async () => {
    const scheduled = { ...INFO, mode: 'scheduled' as const };
    stubApi({
      [LOOKUP]: () => jsonResponse(200, scheduled),
      [JOIN]: () => jsonResponse(201, { ...JOINED, session: scheduled }),
    });
    render(<JoinFlow />);
    const u = await toNameStep();
    await u.type(screen.getByLabelText('Your full name'), 'Aminata Ndiaye');
    await u.click(screen.getByRole('button', { name: 'Join exam' }));

    await waitFor(() => expect(push).toHaveBeenCalledWith('/exam/482913'));
    // The exam page finds the session by its code.
    expect(readSessionInfo('482913')).toEqual(scheduled);
  });

  it('checks the name rule before calling the API', async () => {
    const api = stubApi({ [LOOKUP]: () => jsonResponse(200, INFO) });
    render(<JoinFlow />);
    const u = await toNameStep();
    await u.type(screen.getByLabelText('Your full name'), 'A');
    await u.click(screen.getByRole('button', { name: 'Join exam' }));

    const field = screen.getByLabelText('Your full name');
    await waitFor(() => expect(field.getAttribute('aria-invalid')).toBe('true'));
    expect(field.getAttribute('aria-describedby')).toBe('jname-error');
    expect(screen.getByText(/^Enter your full name/).id).toBe('jname-error');
    expect(api.sent.map(({ route }) => route)).toEqual([LOOKUP]);
  });

  it('shows NAME_TAKEN under the field, linked and focused', async () => {
    const message = 'Someone with this name has already joined. Add your surname or an initial.';
    stubApi({
      [LOOKUP]: () => jsonResponse(200, INFO),
      [JOIN]: () => errorResponse(409, 'NAME_TAKEN', message),
    });
    const { container } = render(<JoinFlow />);
    const u = await toNameStep();
    await u.type(screen.getByLabelText('Your full name'), 'Aminata Ndiaye');
    await u.click(screen.getByRole('button', { name: 'Join exam' }));

    const error = await screen.findByText(message);
    const field = screen.getByLabelText('Your full name');
    expect(field.getAttribute('aria-describedby')).toBe(error.id);
    expect(field.getAttribute('aria-invalid')).toBe('true');
    await waitFor(() => expect(document.activeElement).toBe(field));
    expect(push).not.toHaveBeenCalled();
    await expectAccessible(container);
  });

  it('puts a name VALIDATION_ERROR from the API on the field', async () => {
    stubApi({
      [LOOKUP]: () => jsonResponse(200, INFO),
      [JOIN]: () =>
        errorResponse(400, 'VALIDATION_ERROR', 'msg', [
          { path: 'name', message: 'Use letters, spaces, apostrophes, dots or hyphens only.' },
        ]),
    });
    render(<JoinFlow />);
    const u = await toNameStep();
    await u.type(screen.getByLabelText('Your full name'), 'Aminata Ndiaye');
    await u.click(screen.getByRole('button', { name: 'Join exam' }));

    expect(
      await screen.findByText('Use letters, spaces, apostrophes, dots or hyphens only.'),
    ).toBeDefined();
    expect(screen.getByLabelText('Your full name').getAttribute('aria-invalid')).toBe('true');
  });
});

describe('Lobby', () => {
  it('greets the student by the name they joined with', async () => {
    sessionStorage.setItem('gr_sn_482913', 'Aminata Ndiaye');
    const { container } = render(<Lobby code="482913" />);
    expect(
      screen.getByRole('heading', { level: 1, name: 'You’re in, Aminata Ndiaye' }),
    ).toBeDefined();
    expect(screen.getByText(/Waiting for your teacher to start the exam\./).textContent).toBe(
      'Waiting for your teacher to start the exam.Keep this page open. It will begin automatically.',
    );
    expect(screen.getByText('Step 3 of 3')).toBeDefined();
    await expectAccessible(container);
  });

  it('still welcomes a student whose name is not known', () => {
    render(<Lobby code="482913" />);
    expect(screen.getByRole('heading', { level: 1, name: 'You’re in' })).toBeDefined();
  });
});
