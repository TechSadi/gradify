// @vitest-environment jsdom
import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { errorResponse, jsonResponse, USER } from '@/test/fixtures';
import { AuthProvider } from './AuthProvider';
import { clearSession, hasSignedInHint, setSession } from './session';
import { useAuth } from './useAuth';

const fetchMock = vi.fn<typeof fetch>();

function Probe() {
  const { status, user, signedOutTo, signOut, endSession, retry } = useAuth();
  const [failed, setFailed] = useState(false);
  return (
    <div>
      <p data-testid="status">{status}</p>
      <p data-testid="user">{user?.name ?? '-'}</p>
      <p data-testid="to">{signedOutTo ?? '-'}</p>
      <button onClick={() => void signOut().catch(() => setFailed(true))}>Sign out</button>
      <p data-testid="failed">{String(failed)}</p>
      <button onClick={() => endSession('/')}>End session</button>
      <button onClick={retry}>Retry</button>
    </div>
  );
}

const renderProvider = () =>
  render(
    <AuthProvider>
      <Probe />
    </AuthProvider>,
  );
const status = () => screen.getByTestId('status').textContent;

beforeEach(() => vi.stubGlobal('fetch', fetchMock));
afterEach(() => {
  act(() => clearSession());
  fetchMock.mockReset();
  vi.unstubAllGlobals();
});

describe('AuthProvider', () => {
  it('never calls the API without the signed-in hint', async () => {
    renderProvider();
    await waitFor(() => expect(status()).toBe('signedOut'));
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('refreshes once on load when the hint is there', async () => {
    document.cookie = 'gr_si=1; Path=/';
    fetchMock.mockResolvedValue(jsonResponse(200, { accessToken: 't', user: USER }));

    renderProvider();
    expect(status()).toBe('loading');

    await waitFor(() => expect(status()).toBe('signedIn'));
    expect(screen.getByTestId('user').textContent).toBe('Aminata Ndiaye');
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('is signed out when the refresh is refused', async () => {
    document.cookie = 'gr_si=1; Path=/';
    fetchMock.mockResolvedValue(errorResponse(401, 'UNAUTHENTICATED'));

    renderProvider();
    await waitFor(() => expect(status()).toBe('signedOut'));
  });

  it('reports an error when the API is unreachable, and can retry', async () => {
    document.cookie = 'gr_si=1; Path=/';
    fetchMock.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    fetchMock.mockResolvedValueOnce(jsonResponse(200, { accessToken: 't', user: USER }));

    renderProvider();
    await waitFor(() => expect(status()).toBe('error'));

    await userEvent.click(screen.getByRole('button', { name: 'Retry' }));
    await waitFor(() => expect(status()).toBe('signedIn'));
  });

  it('follows sign-ins made elsewhere, such as the sign-in form', async () => {
    renderProvider();
    await waitFor(() => expect(status()).toBe('signedOut'));

    act(() => setSession({ accessToken: 't', user: USER }));
    expect(status()).toBe('signedIn');
  });

  it('signs out through the API and forgets the session', async () => {
    renderProvider();
    act(() => setSession({ accessToken: 't', user: USER }));
    fetchMock.mockResolvedValue(new Response(null, { status: 204 }));

    await userEvent.click(screen.getByRole('button', { name: 'Sign out' }));

    await waitFor(() => expect(status()).toBe('signedOut'));
    expect(screen.getByTestId('to').textContent).toBe('/signin');
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/auth/signout',
      expect.objectContaining({ method: 'POST' }),
    );
  });

  it('stays signed in when the API cannot be reached, since the refresh cookie is still there', async () => {
    document.cookie = 'gr_si=1; Path=/';
    fetchMock.mockResolvedValueOnce(jsonResponse(200, { accessToken: 't', user: USER }));
    renderProvider();
    await waitFor(() => expect(status()).toBe('signedIn'));
    fetchMock.mockRejectedValue(new TypeError('Failed to fetch'));

    await userEvent.click(screen.getByRole('button', { name: 'Sign out' }));

    await waitFor(() => expect(screen.getByTestId('failed').textContent).toBe('true'));
    expect(status()).toBe('signedIn');
    expect(hasSignedInHint()).toBe(true);
  });

  it('forgets where the last sign-out went once someone signs in again', async () => {
    renderProvider();
    act(() => setSession({ accessToken: 't', user: USER }));
    await userEvent.click(screen.getByRole('button', { name: 'End session' }));
    expect(screen.getByTestId('to').textContent).toBe('/');

    act(() => setSession({ accessToken: 't2', user: USER }));
    act(() => clearSession());

    expect(status()).toBe('signedOut');
    expect(screen.getByTestId('to').textContent).toBe('-');
  });

  it('ends a session the API already ended, without calling it, and says where to go', async () => {
    renderProvider();
    act(() => setSession({ accessToken: 't', user: USER }));
    fetchMock.mockClear();

    await userEvent.click(screen.getByRole('button', { name: 'End session' }));

    expect(status()).toBe('signedOut');
    expect(screen.getByTestId('to').textContent).toBe('/');
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
