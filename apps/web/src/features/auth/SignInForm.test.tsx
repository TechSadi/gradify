// @vitest-environment jsdom
import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { clearSession, getSession } from '@/lib/auth/session';
import { expectAccessible } from '@/test/axe';
import { errorResponse, jsonResponse, USER } from '@/test/fixtures';
import { SignInForm } from './SignInForm';

const replace = vi.fn();
const search = vi.hoisted(() => ({ value: '' }));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ replace, push: vi.fn() }),
  useSearchParams: () => new URLSearchParams(search.value),
}));

const fetchMock = vi.fn<typeof fetch>();
const sentBody = () => JSON.parse(String(fetchMock.mock.calls[0]?.[1]?.body)) as unknown;

beforeEach(() => {
  vi.stubGlobal('fetch', fetchMock);
  search.value = '';
});
afterEach(() => {
  act(() => clearSession());
  fetchMock.mockReset();
  replace.mockReset();
  vi.unstubAllGlobals();
});

async function fillAndSubmit(email = 'A.Teacher@Example.com ', password = 'correct horse') {
  const user = userEvent.setup({ delay: null });
  if (email) await user.type(screen.getByLabelText('Email'), email);
  if (password) await user.type(screen.getByLabelText('Password'), password);
  await user.click(screen.getByRole('button', { name: 'Sign in' }));
  return user;
}

describe('SignInForm', () => {
  it('matches the mockup and is accessible', async () => {
    const { container } = render(<SignInForm />);
    expect(screen.getByRole('link', { name: 'Continue with Google' }).getAttribute('href')).toBe(
      '/api/auth/google/start',
    );
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.getByLabelText('Email').getAttribute('placeholder')).toBe('you@university.edu');
    expect(screen.getByLabelText('Password').getAttribute('placeholder')).toBe('Your password');
    expect(screen.getByRole('link', { name: 'Forgot password?' }).getAttribute('href')).toBe(
      '/forgot-password',
    );
    expect(screen.getByLabelText('Keep me signed in on this device')).toHaveProperty(
      'checked',
      false,
    );
    expect(screen.getByText(/New to Test Name\?/)).toBeDefined();
    expect(
      screen.getByRole('link', { name: 'Create a teacher account' }).getAttribute('href'),
    ).toBe('/signup');
    await expectAccessible(container);
  });

  it('sends Google the next page and the "Keep me signed in" choice', async () => {
    search.value = 'next=%2Fexams%2Fabc%2Fedit';
    render(<SignInForm />);
    const google = screen.getByRole('link', { name: 'Continue with Google' });
    expect(google.getAttribute('href')).toBe('/api/auth/google/start?next=%2Fexams%2Fabc%2Fedit');

    await userEvent
      .setup({ delay: null })
      .click(screen.getByLabelText('Keep me signed in on this device'));
    expect(google.getAttribute('href')).toBe(
      '/api/auth/google/start?next=%2Fexams%2Fabc%2Fedit&keep=1',
    );
  });

  it('never hands Google a next page on another site', () => {
    search.value = 'next=%2F%2Fevil.example';
    render(<SignInForm />);
    expect(screen.getByRole('link', { name: 'Continue with Google' }).getAttribute('href')).toBe(
      '/api/auth/google/start',
    );
  });

  it('explains a Google sign-in that did not work', async () => {
    search.value = 'error=google';
    const { container } = render(<SignInForm />);

    const alert = screen.getByRole('alert');
    expect(alert.textContent).toBe(
      'We couldn’t sign you in with Google. Try again or use your email and password.',
    );
    await waitFor(() => expect(document.activeElement).toBe(alert));
    await expectAccessible(container);
  });

  it('clears the Google message once the teacher signs in another way', async () => {
    search.value = 'error=google';
    fetchMock.mockResolvedValue(jsonResponse(200, { accessToken: 'tok', user: USER }));
    render(<SignInForm />);
    await fillAndSubmit();

    await waitFor(() => expect(replace).toHaveBeenCalledWith('/dashboard'));
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('shows field errors without calling the API', async () => {
    render(<SignInForm />);
    await fillAndSubmit('not-an-email', '');

    expect(await screen.findByText('Enter a valid email address.')).toBeDefined();
    expect(screen.getByText('Enter your password.')).toBeDefined();
    expect(screen.getByLabelText('Email').getAttribute('aria-invalid')).toBe('true');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('signs in, keeps the token in memory and goes to the dashboard', async () => {
    fetchMock.mockResolvedValue(jsonResponse(200, { accessToken: 'tok', user: USER }));
    render(<SignInForm />);
    const user = userEvent.setup({ delay: null });
    await user.click(screen.getByLabelText('Keep me signed in on this device'));
    await fillAndSubmit();

    await waitFor(() => expect(replace).toHaveBeenCalledWith('/dashboard'));
    expect(fetchMock.mock.calls[0]?.[0]).toBe('/api/auth/signin');
    expect(sentBody()).toEqual({
      email: 'a.teacher@example.com',
      password: 'correct horse',
      keepSignedIn: true,
    });
    expect(getSession()).toEqual({ accessToken: 'tok', user: USER, signedOutTo: null });
    expect(localStorage.length).toBe(0);
  });

  it('returns to a safe next page', async () => {
    search.value = 'next=%2Fexams%2Fabc%2Fedit';
    fetchMock.mockResolvedValue(jsonResponse(200, { accessToken: 'tok', user: USER }));
    render(<SignInForm />);
    await fillAndSubmit();
    await waitFor(() => expect(replace).toHaveBeenCalledWith('/exams/abc/edit'));
  });

  it('sends an unverified teacher straight to the verify screen, not to the next page', async () => {
    search.value = 'next=%2Fsessions';
    const unverified = { ...USER, emailVerified: false };
    fetchMock.mockResolvedValue(jsonResponse(200, { accessToken: 'tok', user: unverified }));
    render(<SignInForm />);
    await fillAndSubmit();

    await waitFor(() => expect(replace).toHaveBeenCalledWith('/verify-email'));
    expect(replace).toHaveBeenCalledTimes(1);
    expect(getSession()).toEqual({ accessToken: 'tok', user: unverified, signedOutTo: null });
  });

  it('ignores a next page on another site', async () => {
    search.value = 'next=%2F%2Fevil.example';
    fetchMock.mockResolvedValue(jsonResponse(200, { accessToken: 'tok', user: USER }));
    render(<SignInForm />);
    await fillAndSubmit();
    await waitFor(() => expect(replace).toHaveBeenCalledWith('/dashboard'));
  });

  it('shows the wrong-credentials state and clears the password', async () => {
    fetchMock.mockResolvedValue(
      errorResponse(401, 'INVALID_CREDENTIALS', 'The email or password is incorrect.'),
    );
    const { container } = render(<SignInForm />);
    await fillAndSubmit();

    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('The email or password is incorrect.');
    await waitFor(() => expect(document.activeElement).toBe(alert));
    expect(screen.getByLabelText('Password')).toHaveProperty('value', '');
    expect(replace).not.toHaveBeenCalled();
    await expectAccessible(container);
  });

  it('shows the locked-out state with a way to reset the password', async () => {
    fetchMock.mockResolvedValue(
      errorResponse(423, 'ACCOUNT_LOCKED', 'Too many failed sign-ins. Try again in 15 minutes.'),
    );
    render(<SignInForm />);
    await fillAndSubmit();

    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('Too many failed sign-ins. Try again in 15 minutes.');
    expect(screen.getByRole('link', { name: 'Reset your password' }).getAttribute('href')).toBe(
      '/forgot-password',
    );
  });

  it('explains a network failure', async () => {
    fetchMock.mockRejectedValue(new TypeError('Failed to fetch'));
    render(<SignInForm />);
    await fillAndSubmit();
    expect((await screen.findByRole('alert')).textContent).toContain('can’t reach the server');
  });
});
