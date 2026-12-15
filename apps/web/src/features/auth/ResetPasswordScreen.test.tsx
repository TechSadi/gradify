// @vitest-environment jsdom
import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { clearSession, getSession, setSession } from '@/lib/auth/session';
import { expectAccessible } from '@/test/axe';
import { errorResponse, USER } from '@/test/fixtures';
import { ResetPasswordScreen } from './ResetPasswordScreen';

const TOKEN = 'abcDEF123_-'.padEnd(43, 'x');
const NEW_PASSWORD = 'amber canoe 17 lantern';
const fetchMock = vi.fn<typeof fetch>();
const call = (index: number) => {
  const [url, init] = fetchMock.mock.calls[index] ?? [];
  return { url, method: init?.method, body: init?.body ? JSON.parse(String(init.body)) : null };
};

function openLink(hash: string) {
  window.history.replaceState(null, '', `/reset-password${hash}`);
}

beforeEach(() => {
  vi.stubGlobal('fetch', fetchMock);
  openLink(`#token=${TOKEN}`);
});
afterEach(() => {
  act(() => clearSession());
  fetchMock.mockReset();
  vi.unstubAllGlobals();
});

async function choose(
  user: ReturnType<typeof userEvent.setup>,
  password: string,
  again = password,
) {
  await user.type(screen.getByLabelText('New password'), password);
  await user.type(screen.getByLabelText('Confirm new password'), again);
  await user.click(screen.getByRole('button', { name: 'Update password' }));
}

describe('ResetPasswordScreen: set a new password', () => {
  it('matches the mockup and is accessible', async () => {
    const { container } = render(<ResetPasswordScreen />);

    expect(screen.getByRole('heading', { level: 1, name: 'Set a new password' })).toBeDefined();
    expect(container.textContent).toContain("Choose a password you haven't used here before.");
    const password = screen.getByLabelText('New password');
    expect(password.getAttribute('type')).toBe('password');
    expect(password.getAttribute('placeholder')).toBe('At least 10 characters');
    expect(password.getAttribute('autocomplete')).toBe('new-password');
    const confirm = screen.getByLabelText('Confirm new password');
    expect(confirm.getAttribute('placeholder')).toBe('Type it again');
    expect(confirm.getAttribute('autocomplete')).toBe('new-password');
    await expectAccessible(container);
  });

  it('takes the token out of the address bar', () => {
    render(<ResetPasswordScreen />);

    expect(window.location.hash).toBe('');
    expect(window.location.pathname).toBe('/reset-password');
  });

  it('checks the length and the match before sending anything', async () => {
    render(<ResetPasswordScreen />);
    const user = userEvent.setup();

    await choose(user, 'short');
    expect(screen.getByText('Use at least 10 characters.')).toBeDefined();

    await user.clear(screen.getByLabelText('New password'));
    await user.clear(screen.getByLabelText('Confirm new password'));
    await choose(user, NEW_PASSWORD, 'something else entirely');
    expect(screen.getByText("The passwords don't match.")).toBeDefined();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('sends the token and the password, then shows Password updated', async () => {
    fetchMock.mockResolvedValueOnce(new Response(null, { status: 204 }));
    act(() => setSession({ accessToken: 'old token', user: USER }));
    const { container } = render(<ResetPasswordScreen />);
    const user = userEvent.setup();

    await choose(user, NEW_PASSWORD);

    const heading = await screen.findByRole('heading', { level: 1, name: 'Password updated' });
    expect(call(0)).toEqual({
      url: '/api/auth/password/reset',
      method: 'POST',
      body: { token: TOKEN, password: NEW_PASSWORD },
    });
    expect(document.activeElement).toBe(heading);
    expect(container.textContent).toContain(
      "You're all set. Use your new password next time you sign in.",
    );
    expect(screen.getByRole('link', { name: 'Back to sign in' }).getAttribute('href')).toBe(
      '/signin',
    );
    // Every session ended on the server, this tab's too.
    expect(getSession().accessToken).toBeNull();
    await expectAccessible(container);
  });

  it('puts a refused password on the field', async () => {
    fetchMock.mockResolvedValueOnce(
      errorResponse(400, 'VALIDATION_ERROR', 'Invalid', [
        { path: 'password', message: 'This password is too common. Choose a different one.' },
      ]),
    );
    render(<ResetPasswordScreen />);
    const user = userEvent.setup();

    await choose(user, 'qwertyuiop12');

    expect(
      await screen.findByText('This password is too common. Choose a different one.'),
    ).toBeDefined();
  });

  it('shows a network failure in an alert and keeps the form', async () => {
    fetchMock.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    render(<ResetPasswordScreen />);
    const user = userEvent.setup();

    await choose(user, NEW_PASSWORD);

    expect((await screen.findByRole('alert')).textContent).toContain('We can’t reach the server.');
    expect(screen.getByLabelText('New password')).toBeDefined();
  });
});

describe('ResetPasswordScreen: a link that does not work', () => {
  const expectInvalid = async () => {
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain(
      'This reset link has expired or was already used. Request a new one.',
    );
    expect(screen.getByRole('link', { name: 'Request a new link' }).getAttribute('href')).toBe(
      '/forgot-password',
    );
    expect(screen.queryByLabelText('New password')).toBeNull();
  };

  it('says so when the server refuses the token', async () => {
    fetchMock.mockResolvedValueOnce(
      errorResponse(
        400,
        'RESET_TOKEN_INVALID',
        'This reset link has expired or was already used. Request a new one.',
      ),
    );
    const { container } = render(<ResetPasswordScreen />);
    const user = userEvent.setup();

    await choose(user, NEW_PASSWORD);

    await expectInvalid();
    await expectAccessible(container);
  });

  it.each([
    ['no token', ''],
    ['a malformed token', '#token=short'],
    ['a token in the wrong place', `#other=${TOKEN}`],
  ])('says so for %s, without calling the API', async (_name, hash) => {
    openLink(hash);
    render(<ResetPasswordScreen />);

    await expectInvalid();
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
