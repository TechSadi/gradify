// @vitest-environment jsdom
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { type AuthContextValue, SIGN_OUT_FAILED } from '@/lib/auth/AuthProvider';
import { clearSession, getSession, setSession } from '@/lib/auth/session';
import { expectAccessible } from '@/test/axe';
import { errorResponse, jsonResponse, USER } from '@/test/fixtures';
import { VerifyEmailScreen } from './VerifyEmailScreen';

const replace = vi.fn();
const push = vi.fn();
vi.mock('next/navigation', () => ({ useRouter: () => ({ replace, push }) }));

const toastError = vi.hoisted(() => vi.fn());
vi.mock('sonner', () => ({ toast: { error: toastError } }));

const auth = vi.hoisted(() => ({ value: {} as AuthContextValue }));
vi.mock('@/lib/auth/useAuth', () => ({ useAuth: () => auth.value }));

const UNVERIFIED = { ...USER, email: 'a.ndiaye@ucad.edu.sn', emailVerified: false };
const signOut = vi.fn(async () => {});
const signedIn: AuthContextValue = {
  status: 'signedIn',
  user: UNVERIFIED,
  signedOutTo: null,
  signOut,
  endSession: vi.fn(),
  retry: vi.fn(),
};

const fetchMock = vi.fn<typeof fetch>();
const call = (index: number) => {
  const [url, init] = fetchMock.mock.calls[index] ?? [];
  return { url, method: init?.method, body: init?.body ? JSON.parse(String(init.body)) : null };
};

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  vi.stubGlobal('fetch', fetchMock);
  auth.value = signedIn;
  act(() => setSession({ accessToken: 'token', user: UNVERIFIED }));
});
afterEach(() => {
  act(() => clearSession());
  fetchMock.mockReset();
  replace.mockReset();
  push.mockReset();
  signOut.mockClear();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

const setup = () => userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
const digits = () => screen.getAllByRole('textbox');
const codeValue = () =>
  digits()
    .map((input) => (input as HTMLInputElement).value)
    .join('');

async function typeCode(user: ReturnType<typeof setup>, code: string) {
  await user.click(digits()[0]!);
  await user.keyboard(code);
}
const submit = (user: ReturnType<typeof setup>) =>
  user.click(screen.getByRole('button', { name: 'Verify email' }));

describe('VerifyEmailScreen: enter code', () => {
  it('matches the mockup and is accessible', async () => {
    const { container } = render(<VerifyEmailScreen />);

    expect(screen.getByRole('heading', { level: 1, name: 'Verify your email' })).toBeDefined();
    expect(container.textContent).toContain(
      'We sent a 6-digit code to a.ndiaye@ucad.edu.sn. Enter it below to activate your account.',
    );
    expect(screen.getByRole('group', { name: 'Verification code' })).toBeDefined();
    expect(digits()).toHaveLength(6);
    expect(digits()[0]!.getAttribute('aria-label')).toBe('Digit 1 of 6');
    expect(digits()[0]!.getAttribute('autocomplete')).toBe('one-time-code');
    expect(digits()[0]!.getAttribute('inputmode')).toBe('numeric');
    expect(container.textContent).toContain('Wrong email?');
    expect(screen.getByRole('button', { name: 'Change it' })).toBeDefined();
    await expectAccessible(container);
  });

  it('moves to the next box as digits are typed, and back on Backspace', async () => {
    render(<VerifyEmailScreen />);
    const user = setup();

    await typeCode(user, '12a3');
    expect(codeValue()).toBe('123');
    expect(document.activeElement).toBe(digits()[3]);

    await user.keyboard('{Backspace}');
    expect(codeValue()).toBe('12');
    expect(document.activeElement).toBe(digits()[2]);
  });

  it('fills every box from a pasted code', async () => {
    render(<VerifyEmailScreen />);

    fireEvent.paste(digits()[0]!, { clipboardData: { getData: () => ' 482 913 ' } });

    expect(codeValue()).toBe('482913');
    expect(document.activeElement).toBe(digits()[5]);
  });

  it('asks for all 6 digits without calling the API', async () => {
    render(<VerifyEmailScreen />);
    const user = setup();
    await typeCode(user, '123');
    await submit(user);

    expect(await screen.findByText('Enter the 6-digit code.')).toBeDefined();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('shows the verified state with both ways forward, and marks the session verified', async () => {
    fetchMock.mockResolvedValueOnce(
      jsonResponse(200, { user: { ...UNVERIFIED, emailVerified: true } }),
    );
    const { container } = render(<VerifyEmailScreen />);
    const user = setup();
    await typeCode(user, '482913');
    await submit(user);

    expect(await screen.findByRole('heading', { level: 1, name: "You're verified" })).toBeDefined();
    expect(call(0)).toEqual({
      url: '/api/auth/verify-email',
      method: 'POST',
      body: { code: '482913' },
    });
    expect(container.textContent).toContain(
      "Your teacher account is ready. Let's create your first exam.",
    );
    expect(screen.getByRole('link', { name: 'Create my first exam' }).getAttribute('href')).toBe(
      '/exams/new',
    );
    expect(screen.getByRole('link', { name: 'Go to dashboard' }).getAttribute('href')).toBe(
      '/dashboard',
    );
    expect(getSession()).toMatchObject({ accessToken: 'token', user: { emailVerified: true } });
    // Showing the verified state, not bouncing to the dashboard.
    expect(replace).not.toHaveBeenCalled();
    await expectAccessible(container);
  });

  it('shows a wrong code in the alert and clears the boxes', async () => {
    fetchMock.mockResolvedValueOnce(
      errorResponse(400, 'CODE_INVALID', 'That code isn’t right. Check your email and try again.'),
    );
    render(<VerifyEmailScreen />);
    const user = setup();
    await typeCode(user, '111111');
    await submit(user);

    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toBe('That code isn’t right. Check your email and try again.');
    expect(codeValue()).toBe('');
  });
});

describe('VerifyEmailScreen: resend', () => {
  it('counts down 60 s, then sends a new code and counts down again', async () => {
    fetchMock.mockResolvedValueOnce(new Response(null, { status: 204 }));
    render(<VerifyEmailScreen />);
    const user = setup();

    expect(screen.getByText('Resend code in 1:00')).toBeDefined();
    expect(screen.queryByRole('button', { name: 'Resend code' })).toBeNull();
    act(() => vi.advanceTimersByTime(18_000));
    expect(screen.getByText('Resend code in 0:42')).toBeDefined();
    act(() => vi.advanceTimersByTime(42_000));

    await user.click(screen.getByRole('button', { name: 'Resend code' }));

    expect(call(0)).toMatchObject({ url: '/api/auth/verify-email/resend', method: 'POST' });
    expect((await screen.findByRole('status')).textContent).toBe('We sent a new code.');
    expect(screen.getByText('Resend code in 1:00')).toBeDefined();
  });

  it('waits as long as the server says when it refuses', async () => {
    fetchMock.mockResolvedValueOnce(
      new Response(JSON.stringify({ error: { code: 'RATE_LIMITED', message: 'Too many.' } }), {
        status: 429,
        headers: { 'Content-Type': 'application/json', 'Retry-After': '42' },
      }),
    );
    render(<VerifyEmailScreen />);
    const user = setup();
    act(() => vi.advanceTimersByTime(60_000));

    await user.click(screen.getByRole('button', { name: 'Resend code' }));

    expect(await screen.findByText('Resend code in 0:42')).toBeDefined();
  });
});

describe('VerifyEmailScreen: who can see it', () => {
  it('"Change it" signs out and goes to sign up', async () => {
    render(<VerifyEmailScreen />);
    const user = setup();

    await user.click(screen.getByRole('button', { name: 'Change it' }));

    expect(signOut).toHaveBeenCalled();
    await waitFor(() => expect(replace).toHaveBeenCalledWith('/signup'));
    expect(replace).toHaveBeenCalledTimes(1);
  });

  it('"Change it" stays here when signing out fails', async () => {
    signOut.mockRejectedValueOnce(new Error('offline'));
    render(<VerifyEmailScreen />);

    await setup().click(screen.getByRole('button', { name: 'Change it' }));

    await waitFor(() => expect(toastError).toHaveBeenCalledWith(SIGN_OUT_FAILED));
    expect(replace).not.toHaveBeenCalled();
  });

  it('sends a signed-out visitor to sign in, coming back here', () => {
    auth.value = { ...signedIn, status: 'signedOut', user: null };
    render(<VerifyEmailScreen />);

    expect(replace).toHaveBeenCalledWith('/signin?next=%2Fverify-email');
  });

  it('sends a teacher who is already verified to the dashboard', () => {
    auth.value = { ...signedIn, user: USER };
    render(<VerifyEmailScreen />);

    expect(replace).toHaveBeenCalledWith('/dashboard');
    expect(screen.queryByRole('heading', { name: 'Verify your email' })).toBeNull();
  });

  it('shows a loading state while checking', () => {
    auth.value = { ...signedIn, status: 'loading', user: null };
    render(<VerifyEmailScreen />);

    expect(screen.getByRole('status').textContent).toBe('Loading…');
  });
});
