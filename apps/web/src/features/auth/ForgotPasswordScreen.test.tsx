// @vitest-environment jsdom
import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { expectAccessible } from '@/test/axe';
import { errorResponse } from '@/test/fixtures';
import { ForgotPasswordScreen } from './ForgotPasswordScreen';

const EMAIL = 'a.ndiaye@ucad.edu.sn';
const fetchMock = vi.fn<typeof fetch>();
const call = (index: number) => {
  const [url, init] = fetchMock.mock.calls[index] ?? [];
  return { url, method: init?.method, body: init?.body ? JSON.parse(String(init.body)) : null };
};
const noContent = () => new Response(null, { status: 204 });

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => {
  fetchMock.mockReset();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

const setup = () => userEvent.setup({ advanceTimers: vi.advanceTimersByTime });

async function sendLink(user: ReturnType<typeof setup>, email = EMAIL) {
  await user.type(screen.getByLabelText('Email'), email);
  await user.click(screen.getByRole('button', { name: 'Send reset link' }));
}

describe('ForgotPasswordScreen: forgot', () => {
  it('matches the mockup and is accessible', async () => {
    const { container } = render(<ForgotPasswordScreen />);

    expect(screen.getByRole('heading', { level: 1, name: 'Forgot your password?' })).toBeDefined();
    expect(container.textContent).toContain(
      "Enter the email you signed up with and we'll send you a link to reset it.",
    );
    const email = screen.getByLabelText('Email');
    expect(email.getAttribute('type')).toBe('email');
    expect(email.getAttribute('placeholder')).toBe('you@university.edu');
    expect(email.getAttribute('autocomplete')).toBe('email');
    expect(screen.getByRole('link', { name: '← Back to sign in' }).getAttribute('href')).toBe(
      '/signin',
    );
    await expectAccessible(container);
  });

  it('checks the email before sending anything', async () => {
    render(<ForgotPasswordScreen />);
    const user = setup();

    await sendLink(user, 'not an email');

    expect(screen.getByText('Enter a valid email address.')).toBeDefined();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('sends the email and moves to Check your inbox, with focus on its heading', async () => {
    fetchMock.mockResolvedValueOnce(noContent());
    const { container } = render(<ForgotPasswordScreen />);
    const user = setup();

    await sendLink(user, ` ${EMAIL.toUpperCase()} `);

    const heading = await screen.findByRole('heading', { level: 1, name: 'Check your inbox' });
    expect(call(0)).toEqual({
      url: '/api/auth/password/forgot',
      method: 'POST',
      body: { email: EMAIL },
    });
    expect(document.activeElement).toBe(heading);
    expect(container.textContent).toContain(
      `We sent a reset link to ${EMAIL}. The link works for 30 minutes.`,
    );
    await expectAccessible(container);
  });

  it('shows a network failure in an alert and stays on the form', async () => {
    fetchMock.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    render(<ForgotPasswordScreen />);
    const user = setup();

    await sendLink(user);

    expect((await screen.findByRole('alert')).textContent).toContain('We can’t reach the server.');
    expect(screen.getByRole('heading', { name: 'Forgot your password?' })).toBeDefined();
  });

  it('shows a refusal from the server in an alert', async () => {
    fetchMock.mockResolvedValueOnce(errorResponse(429, 'RATE_LIMITED', 'Too many requests.'));
    render(<ForgotPasswordScreen />);
    const user = setup();

    await sendLink(user);

    expect((await screen.findByRole('alert')).textContent).toContain('Too many requests.');
  });
});

describe('ForgotPasswordScreen: check your inbox', () => {
  async function toInbox(user: ReturnType<typeof setup>) {
    fetchMock.mockResolvedValueOnce(noContent());
    await sendLink(user);
    await screen.findByRole('heading', { name: 'Check your inbox' });
  }

  it('counts down, then resends to the same email', async () => {
    const { container } = render(<ForgotPasswordScreen />);
    const user = setup();
    await toInbox(user);

    expect(container.textContent).toContain("Didn't get it? Check spam, or resend in 1:00");
    expect(screen.queryByRole('button', { name: 'resend' })).toBeNull();
    act(() => vi.advanceTimersByTime(18_000));
    expect(screen.getByText('resend in 0:42')).toBeDefined();
    act(() => vi.advanceTimersByTime(42_000));

    fetchMock.mockResolvedValueOnce(noContent());
    await user.click(screen.getByRole('button', { name: 'resend' }));

    expect(call(1)).toEqual({
      url: '/api/auth/password/forgot',
      method: 'POST',
      body: { email: EMAIL },
    });
    expect((await screen.findByRole('status')).textContent).toBe('We sent a new link.');
    expect(screen.getByText('resend in 1:00')).toBeDefined();
  });

  it('waits as long as the server says when it refuses', async () => {
    render(<ForgotPasswordScreen />);
    const user = setup();
    await toInbox(user);
    act(() => vi.advanceTimersByTime(60_000));
    fetchMock.mockResolvedValueOnce(
      new Response(JSON.stringify({ error: { code: 'RATE_LIMITED', message: 'Too many.' } }), {
        status: 429,
        headers: { 'Content-Type': 'application/json', 'Retry-After': '1800' },
      }),
    );

    await user.click(screen.getByRole('button', { name: 'resend' }));

    expect(await screen.findByText('resend in 30:00')).toBeDefined();
  });
});
