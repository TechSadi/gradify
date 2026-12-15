// @vitest-environment jsdom
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { expectAccessible } from '@/test/axe';
import { USER } from '@/test/fixtures';
import type { AuthContextValue } from './AuthProvider';
import { RequireTeacher } from './RequireTeacher';

const replace = vi.fn();
vi.mock('next/navigation', () => ({
  useRouter: () => ({ replace }),
  usePathname: () => '/exams/abc/edit',
}));

const auth = vi.hoisted(() => ({ value: {} as AuthContextValue }));
vi.mock('./useAuth', () => ({ useAuth: () => auth.value }));

const base: AuthContextValue = {
  status: 'loading',
  user: null,
  signedOutTo: null,
  signOut: vi.fn(),
  endSession: vi.fn(),
  retry: vi.fn(),
};

const renderGuard = () =>
  render(
    <RequireTeacher>
      <p>Secret teacher page</p>
    </RequireTeacher>,
  );

beforeEach(() => {
  replace.mockReset();
  auth.value = base;
});

describe('RequireTeacher', () => {
  it('shows a loading state, not the page, while checking', async () => {
    const { container } = renderGuard();
    expect(screen.getByRole('status').textContent).toBe('Loading…');
    expect(screen.queryByText('Secret teacher page')).toBeNull();
    await expectAccessible(container);
  });

  it('shows the page to a signed-in teacher', () => {
    auth.value = { ...base, status: 'signedIn', user: USER };
    renderGuard();
    expect(screen.getByText('Secret teacher page')).toBeDefined();
    expect(replace).not.toHaveBeenCalled();
  });

  it('sends a teacher who has not verified their email to the verify screen', () => {
    auth.value = { ...base, status: 'signedIn', user: { ...USER, emailVerified: false } };
    renderGuard();
    expect(replace).toHaveBeenCalledWith('/verify-email');
    expect(screen.queryByText('Secret teacher page')).toBeNull();
    expect(screen.getByRole('status').textContent).toBe('Loading…');
  });

  it('sends a signed-out visitor to sign in, coming back here afterwards', () => {
    auth.value = { ...base, status: 'signedOut' };
    renderGuard();
    expect(replace).toHaveBeenCalledWith('/signin?next=%2Fexams%2Fabc%2Fedit');
    expect(screen.queryByText('Secret teacher page')).toBeNull();
  });

  it('sends a teacher who just signed out to plain sign in', () => {
    auth.value = { ...base, status: 'signedOut', signedOutTo: '/signin' };
    renderGuard();
    expect(replace).toHaveBeenCalledWith('/signin');
  });

  it('sends a teacher whose account was deleted to the page they were sent to', () => {
    auth.value = { ...base, status: 'signedOut', signedOutTo: '/' };
    renderGuard();
    expect(replace).toHaveBeenCalledWith('/');
  });

  it('offers a retry when the server cannot be reached', async () => {
    const retry = vi.fn();
    auth.value = { ...base, status: 'error', retry };
    const { container } = renderGuard();

    expect(screen.getByRole('heading', { name: 'We can’t reach the server' })).toBeDefined();
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(retry).toHaveBeenCalled();
    await expectAccessible(container);
  });
});
