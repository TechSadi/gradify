// @vitest-environment jsdom
import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { clearSession, getSession } from '@/lib/auth/session';
import { expectAccessible } from '@/test/axe';
import { errorResponse, jsonResponse, USER } from '@/test/fixtures';
import { SignUpForm } from './SignUpForm';

const push = vi.fn();
vi.mock('next/navigation', () => ({ useRouter: () => ({ push, replace: vi.fn() }) }));

// The real estimator is large; its scoring is zxcvbn-ts's job.
const check = vi.hoisted(() => vi.fn((_password: string, _inputs?: string[]) => ({ score: 2 })));
vi.mock('./loadZxcvbn', () => ({ loadZxcvbn: () => Promise.resolve(check) }));

const fetchMock = vi.fn<typeof fetch>();
const sentBody = () => JSON.parse(String(fetchMock.mock.calls[0]?.[1]?.body)) as unknown;

beforeEach(() => vi.stubGlobal('fetch', fetchMock));
afterEach(() => {
  act(() => clearSession());
  fetchMock.mockReset();
  push.mockReset();
  check.mockClear();
  vi.unstubAllGlobals();
});

async function fill({
  name = 'Aminata Ndiaye',
  email = 'aminata@example.com',
  password = 'a long passphrase',
  school = '',
  terms = true,
} = {}) {
  const user = userEvent.setup({ delay: null });
  if (name) await user.type(screen.getByLabelText('Full name'), name);
  if (email) await user.type(screen.getByLabelText('Work or school email'), email);
  if (password) await user.type(screen.getByLabelText('Password'), password);
  if (school) await user.type(screen.getByLabelText(/School or university/), school);
  if (terms) await user.click(screen.getByRole('checkbox'));
  return user;
}
const submit = (user: ReturnType<typeof userEvent.setup>) =>
  user.click(screen.getByRole('button', { name: 'Create account' }));

describe('SignUpForm', () => {
  it('matches the mockup and is accessible', async () => {
    const { container } = render(<SignUpForm />);
    // Sign-up has no "Keep me signed in": a browser session, as with email.
    expect(screen.getByRole('link', { name: 'Sign up with Google' }).getAttribute('href')).toBe(
      '/api/auth/google/start',
    );
    expect(screen.getByLabelText('Full name').getAttribute('placeholder')).toBe(
      'e.g. Aminata Ndiaye',
    );
    expect(screen.getByLabelText('Password').getAttribute('placeholder')).toBe(
      'At least 10 characters',
    );
    expect(screen.getByLabelText(/School or university/).getAttribute('placeholder')).toBe(
      'e.g. Université Cheikh Anta Diop',
    );
    expect(screen.getByRole('checkbox')).toHaveProperty('checked', false);
    expect(screen.getByRole('link', { name: 'Terms of Service' }).getAttribute('href')).toBe(
      '/terms',
    );
    expect(screen.getByRole('link', { name: 'Privacy Policy' }).getAttribute('href')).toBe(
      '/privacy',
    );
    expect(screen.getByRole('link', { name: 'Sign in' }).getAttribute('href')).toBe('/signin');
    await expectAccessible(container);
  });

  it('shows field errors without calling the API', async () => {
    render(<SignUpForm />);
    const user = await fill({ name: 'A', email: 'nope', password: 'short', terms: false });
    await submit(user);

    expect(await screen.findByText('Enter your full name.')).toBeDefined();
    expect(screen.getByText('Enter a valid email address.')).toBeDefined();
    expect(screen.getByText('Use at least 10 characters.')).toBeDefined();
    expect(screen.getByText('Accept the terms to continue.')).toBeDefined();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('shows the password strength hint while typing', async () => {
    render(<SignUpForm />);
    await userEvent.setup({ delay: null }).type(screen.getByLabelText('Password'), 'aminata2026');

    expect(await screen.findByText('Good. Add a symbol to make it stronger.')).toBeDefined();
    expect(check).toHaveBeenLastCalledWith('aminata2026', []);
  });

  it('creates the account and goes to email verification', async () => {
    fetchMock.mockResolvedValue(
      jsonResponse(201, { accessToken: 'tok', user: { ...USER, emailVerified: false } }),
    );
    render(<SignUpForm />);
    const user = await fill({ school: '  UCAD ' });
    await submit(user);

    await waitFor(() => expect(push).toHaveBeenCalledWith('/verify-email'));
    expect(fetchMock.mock.calls[0]?.[0]).toBe('/api/auth/signup');
    expect(sentBody()).toEqual({
      name: 'Aminata Ndiaye',
      email: 'aminata@example.com',
      password: 'a long passphrase',
      school: 'UCAD',
      acceptTerms: true,
    });
    expect(getSession().accessToken).toBe('tok');
  });

  it('leaves an empty school out', async () => {
    fetchMock.mockResolvedValue(jsonResponse(201, { accessToken: 'tok', user: USER }));
    render(<SignUpForm />);
    await submit(await fill());
    await waitFor(() => expect(push).toHaveBeenCalled());
    expect(sentBody()).not.toHaveProperty('school');
  });

  it('points to sign in when the email is taken', async () => {
    fetchMock.mockResolvedValue(
      errorResponse(
        409,
        'EMAIL_TAKEN',
        'An account with this email already exists. Sign in instead.',
      ),
    );
    render(<SignUpForm />);
    await submit(await fill());

    expect(await screen.findByText(/An account with this email already exists/)).toBeDefined();
    expect(screen.getByLabelText('Work or school email').getAttribute('aria-invalid')).toBe('true');
    expect(screen.getByRole('link', { name: 'Sign in instead' }).getAttribute('href')).toBe(
      '/signin',
    );
    expect(push).not.toHaveBeenCalled();
  });

  it('puts server validation errors on their fields, such as a breached password', async () => {
    fetchMock.mockResolvedValue(
      errorResponse(400, 'VALIDATION_ERROR', 'Check the details and try again.', [
        { path: 'password', message: 'This password is too common. Choose a different one.' },
      ]),
    );
    render(<SignUpForm />);
    await submit(await fill());

    expect(
      await screen.findByText('This password is too common. Choose a different one.'),
    ).toBeDefined();
    expect(screen.getByLabelText('Password').getAttribute('aria-invalid')).toBe('true');
  });

  it('shows other failures in an alert', async () => {
    fetchMock.mockResolvedValue(
      errorResponse(429, 'RATE_LIMITED', 'Too many requests. Wait a moment and try again.'),
    );
    render(<SignUpForm />);
    await submit(await fill());
    expect((await screen.findByRole('alert')).textContent).toContain('Too many requests.');
  });
});
