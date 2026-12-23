// @vitest-environment jsdom
import type { UserDTO } from '@gradify/shared';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AuthContextValue } from '@/lib/auth/AuthProvider';
import { clearSession, getSession, setSession } from '@/lib/auth/session';
import { expectAccessible } from '@/test/axe';
import { errorResponse, jsonResponse, USER } from '@/test/fixtures';
import { SettingsScreen } from './SettingsScreen';

const replace = vi.fn();
const search = vi.hoisted(() => ({ value: '' }));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ replace, push: vi.fn() }),
  useSearchParams: () => new URLSearchParams(search.value),
}));

const theme = vi.hoisted(() => ({ value: 'system', set: vi.fn() }));
vi.mock('next-themes', () => ({
  useTheme: () => ({ theme: theme.value, setTheme: theme.set }),
}));

const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock('sonner', () => ({ toast }));

const leaveFor = vi.hoisted(() => vi.fn());
vi.mock('./leavePage', () => ({ leaveFor }));

// The real flag, unless a test turns the plans on.
const plans = vi.hoisted(() => ({ shown: undefined as boolean | undefined }));
vi.mock('@/lib/features', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/features')>();
  return {
    get SHOW_PLANS() {
      return plans.shown ?? actual.SHOW_PLANS;
    },
  };
});

const endSession = vi.fn();
vi.mock('@/lib/auth/useAuth', () => ({
  useAuth: (): Partial<AuthContextValue> => ({ endSession }),
}));

const fetchMock = vi.fn<typeof fetch>();
const call = (index: number) => {
  const [url, init] = fetchMock.mock.calls[index] ?? [];
  return {
    url,
    method: init?.method,
    body: init?.body ? (JSON.parse(String(init.body)) as unknown) : undefined,
  };
};

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-12-09T18:00:00Z'));
  vi.stubGlobal('fetch', fetchMock);
  search.value = '';
  theme.value = 'system';
  plans.shown = undefined;
});
afterEach(() => {
  act(() => clearSession());
  fetchMock.mockReset();
  vi.unstubAllGlobals();
  vi.useRealTimers();
  vi.clearAllMocks();
});

function renderScreen(user: UserDTO = USER) {
  act(() => setSession({ accessToken: 'token', user }));
  const view = render(<SettingsScreen user={user} />);
  return { ...view, ue: userEvent.setup({ delay: null, advanceTimers: vi.advanceTimersByTime }) };
}

describe('SettingsScreen tabs', () => {
  it('opens on Profile and sign-in, and puts the tab in the address', async () => {
    const { ue } = renderScreen();

    const tabs = within(screen.getByRole('tablist', { name: 'Settings sections' }));
    expect(tabs.getAllByRole('tab').map((tab) => tab.textContent)).toEqual([
      'Profile and sign-in',
      'Notifications',
    ]);
    expect(
      tabs.getByRole('tab', { name: 'Profile and sign-in' }).getAttribute('aria-selected'),
    ).toBe('true');

    await ue.click(tabs.getByRole('tab', { name: 'Notifications' }));
    expect(replace).toHaveBeenCalledWith('/settings?tab=notifications', { scroll: false });
  });

  it.each([
    ['plan', 'Profile and sign-in'],
    ['notifications', 'Notifications'],
    ['nonsense', 'Profile and sign-in'],
  ])('reads ?tab=%s', (tab, selected) => {
    search.value = `tab=${tab}`;
    renderScreen();
    expect(screen.getByRole('tab', { name: selected }).getAttribute('aria-selected')).toBe('true');
  });
});

describe('Profile', () => {
  it('shows the profile with the email read-only, and is accessible', async () => {
    const { container } = renderScreen({ ...USER, school: 'UCAD' });

    expect(screen.getByLabelText('Full name')).toHaveProperty('value', USER.name);
    expect(screen.getByLabelText('Display title')).toHaveProperty('value', 'Lecturer');
    expect(screen.getByLabelText('School or university')).toHaveProperty('value', 'UCAD');
    const email = screen.getByLabelText('Email');
    expect(email).toHaveProperty('value', USER.email);
    expect(email).toHaveProperty('readOnly', true);
    expect(screen.queryByText('Change photo')).toBeNull();
    await expectAccessible(container);
  });

  it('saves only what changed and updates the signed-in teacher', async () => {
    const saved = { ...USER, name: 'Dr. Aminata Ndiaye', school: null };
    fetchMock.mockResolvedValueOnce(jsonResponse(200, saved));
    const { ue } = renderScreen();

    const save = screen.getByRole('button', { name: 'Save changes' });
    expect(save).toHaveProperty('disabled', true);
    await ue.clear(screen.getByLabelText('Full name'));
    await ue.type(screen.getByLabelText('Full name'), 'Dr. Aminata Ndiaye');
    await ue.click(save);

    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Changes saved.'));
    expect(call(0)).toEqual({
      url: '/api/users/me',
      method: 'PATCH',
      body: { name: 'Dr. Aminata Ndiaye' },
    });
    expect(getSession().user?.name).toBe('Dr. Aminata Ndiaye');
  });

  it('shows errors under the fields, from the form and from the API', async () => {
    const { ue } = renderScreen();

    await ue.clear(screen.getByLabelText('Full name'));
    await ue.click(screen.getByRole('button', { name: 'Save changes' }));
    expect(await screen.findByText('Enter your full name.')).toBeDefined();
    expect(fetchMock).not.toHaveBeenCalled();

    fetchMock.mockResolvedValueOnce(
      errorResponse(400, 'VALIDATION_ERROR', 'Check', [
        { path: 'school', message: 'Use 150 characters or fewer.' },
      ]),
    );
    await ue.type(screen.getByLabelText('Full name'), 'Awa Diop');
    await ue.type(screen.getByLabelText('School or university'), 'UCAD');
    await ue.click(screen.getByRole('button', { name: 'Save changes' }));
    expect(await screen.findByText('Use 150 characters or fewer.')).toBeDefined();
  });
});

describe('Google', () => {
  it('connects Google by going to the address the API gives', async () => {
    const url = 'https://accounts.google.com/o/oauth2/v2/auth?state=x';
    fetchMock.mockResolvedValueOnce(jsonResponse(200, { url }));
    const { ue } = renderScreen();

    expect(screen.getByText('Not connected')).toBeDefined();
    await ue.click(screen.getByRole('button', { name: 'Connect' }));

    await waitFor(() => expect(leaveFor).toHaveBeenCalledWith(url));
    expect(call(0)).toMatchObject({ url: '/api/auth/google/link', method: 'POST' });
  });

  it('disconnects Google from an account with a password', async () => {
    const linked = { ...USER, googleLinked: true, googleEmail: 'aminata@gmail.com' };
    fetchMock.mockResolvedValueOnce(jsonResponse(200, USER));
    const { ue } = renderScreen(linked);

    expect(screen.getByText('Connected as aminata@gmail.com')).toBeDefined();
    await ue.click(screen.getByRole('button', { name: 'Disconnect' }));

    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Google is disconnected.'));
    expect(call(0)).toMatchObject({ url: '/api/auth/google/link', method: 'DELETE' });
    expect(getSession().user?.googleLinked).toBe(false);
  });

  it('offers no Disconnect to a Google-only account, which needs Google to sign in', () => {
    renderScreen({
      ...USER,
      hasPassword: false,
      passwordChangedAt: null,
      googleLinked: true,
      googleEmail: USER.email,
    });
    expect(screen.queryByRole('button', { name: 'Disconnect' })).toBeNull();
  });

  it.each([
    ['linked', 'success', 'Google is connected.'],
    ['taken', 'error', 'That Google account is already connected to another account.'],
    ['error', 'error', 'We couldn’t connect Google. Try again.'],
  ] as const)('says how a link ended (?google=%s) and tidies the address', (result, kind, text) => {
    search.value = `tab=profile&google=${result}`;
    renderScreen();
    expect(toast[kind]).toHaveBeenCalledWith(text);
    expect(replace).toHaveBeenCalledWith('/settings?tab=profile', { scroll: false });
  });
});

describe('Password', () => {
  it('says when the password was last changed', () => {
    renderScreen();
    expect(screen.getByText('Last changed 3 months ago')).toBeDefined();
  });

  it('changes the password and keeps this browser signed in', async () => {
    const response = {
      accessToken: 'new-token',
      user: { ...USER, passwordChangedAt: '2026-12-09T18:00:00.000Z' },
    };
    fetchMock.mockResolvedValueOnce(errorResponse(401, 'INVALID_CREDENTIALS'));
    fetchMock.mockResolvedValueOnce(jsonResponse(200, response));
    const { ue } = renderScreen();

    await ue.click(screen.getByRole('button', { name: 'Change password' }));
    const dialog = screen.getByRole('dialog', { name: 'Change password' });
    await ue.type(within(dialog).getByLabelText('Current password'), 'wrong password');
    await ue.type(within(dialog).getByLabelText('New password'), 'amber canoe 17 lantern');
    await ue.click(within(dialog).getByRole('button', { name: 'Change password' }));
    expect(await within(dialog).findByText('That password isn’t right.')).toBeDefined();

    await ue.clear(within(dialog).getByLabelText('Current password'));
    await ue.type(within(dialog).getByLabelText('Current password'), 'violet tractor 42');
    await ue.click(within(dialog).getByRole('button', { name: 'Change password' }));

    await waitFor(() =>
      expect(toast.success).toHaveBeenCalledWith(
        'Password changed. You’re signed out on your other devices.',
      ),
    );
    expect(call(1)).toEqual({
      url: '/api/auth/password/change',
      method: 'POST',
      body: { currentPassword: 'violet tractor 42', newPassword: 'amber canoe 17 lantern' },
    });
    expect(getSession().accessToken).toBe('new-token');
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('sends a Google-only teacher a link to set a password', async () => {
    fetchMock.mockResolvedValueOnce(new Response(null, { status: 204 }));
    const { ue } = renderScreen({
      ...USER,
      hasPassword: false,
      passwordChangedAt: null,
      googleLinked: true,
      googleEmail: USER.email,
    });

    expect(screen.getByText('No password yet. You sign in with Google.')).toBeDefined();
    await ue.click(screen.getByRole('button', { name: 'Set a password' }));

    await waitFor(() =>
      expect(toast.success).toHaveBeenCalledWith('We sent you a link to set a password.'),
    );
    expect(call(0)).toEqual({
      url: '/api/auth/password/forgot',
      method: 'POST',
      body: { email: USER.email },
    });
  });
});

describe('Appearance', () => {
  it('applies the choice at once and saves it on the account', async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse(200, { ...USER, theme: 'dark' }));
    const { ue } = renderScreen();

    const group = screen.getByRole('radiogroup', { name: 'Appearance' });
    expect(within(group).getByRole('radio', { name: 'System' })).toHaveProperty('checked', true);
    await ue.click(within(group).getByRole('radio', { name: 'Dark' }));

    expect(theme.set).toHaveBeenCalledWith('dark');
    await waitFor(() =>
      expect(call(0)).toEqual({ url: '/api/users/me', method: 'PATCH', body: { theme: 'dark' } }),
    );
    await waitFor(() => expect(getSession().user?.theme).toBe('dark'));
  });

  it('goes back to the previous choice when saving fails', async () => {
    fetchMock.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    const { ue } = renderScreen();

    await ue.click(screen.getByRole('radio', { name: 'Light' }));

    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith('We couldn’t save your appearance. Try again.'),
    );
    expect(theme.set).toHaveBeenLastCalledWith('system');
  });
});

describe('Sign out of all devices', () => {
  it('asks first, then signs out everywhere and leaves for sign in', async () => {
    fetchMock.mockResolvedValueOnce(new Response(null, { status: 204 }));
    const { ue } = renderScreen();

    await ue.click(screen.getByRole('button', { name: 'Sign out everywhere' }));
    const dialog = screen.getByRole('dialog', { name: 'Sign out of all devices?' });
    await ue.click(within(dialog).getByRole('button', { name: 'Sign out everywhere' }));

    await waitFor(() => expect(endSession).toHaveBeenCalledWith('/signin'));
    expect(call(0)).toMatchObject({ url: '/api/auth/signout-all', method: 'POST' });
  });
});

describe('Delete account', () => {
  it('needs the account email typed, and the password, before it deletes', async () => {
    fetchMock.mockResolvedValueOnce(new Response(null, { status: 204 }));
    const { ue } = renderScreen();

    await ue.click(screen.getByRole('button', { name: 'Delete account' }));
    const dialog = screen.getByRole('dialog', { name: 'Delete your account?' });
    const confirm = within(dialog).getByRole('button', { name: 'Delete account' });
    expect(confirm).toHaveProperty('disabled', true);

    await ue.type(within(dialog).getByLabelText('Type your email to confirm'), 'someone@else.com');
    expect(confirm).toHaveProperty('disabled', true);
    await ue.clear(within(dialog).getByLabelText('Type your email to confirm'));
    await ue.type(
      within(dialog).getByLabelText('Type your email to confirm'),
      USER.email.toUpperCase(),
    );
    await ue.type(within(dialog).getByLabelText('Password'), 'violet tractor 42');
    expect(confirm).toHaveProperty('disabled', false);
    await ue.click(confirm);

    await waitFor(() => expect(endSession).toHaveBeenCalledWith('/'));
    expect(toast.success).toHaveBeenCalledWith('Your account was deleted.', { duration: 10_000 });
    expect(call(0)).toEqual({
      url: '/api/users/me',
      method: 'DELETE',
      body: { confirmEmail: USER.email.toUpperCase(), password: 'violet tractor 42' },
    });
  });

  it('asks a Google-only teacher for the email alone', async () => {
    const { ue } = renderScreen({
      ...USER,
      hasPassword: false,
      passwordChangedAt: null,
      googleLinked: true,
      googleEmail: USER.email,
    });

    await ue.click(screen.getByRole('button', { name: 'Delete account' }));

    const dialog = screen.getByRole('dialog', { name: 'Delete your account?' });
    expect(within(dialog).queryByLabelText('Password')).toBeNull();
  });

  it('shows a wrong password under the field and deletes nothing', async () => {
    fetchMock.mockResolvedValueOnce(errorResponse(401, 'INVALID_CREDENTIALS'));
    const { ue } = renderScreen();

    await ue.click(screen.getByRole('button', { name: 'Delete account' }));
    const dialog = screen.getByRole('dialog', { name: 'Delete your account?' });
    await ue.type(within(dialog).getByLabelText('Type your email to confirm'), USER.email);
    await ue.type(within(dialog).getByLabelText('Password'), 'wrong');
    await ue.click(within(dialog).getByRole('button', { name: 'Delete account' }));

    expect(await within(dialog).findByText('That password isn’t right.')).toBeDefined();
    expect(endSession).not.toHaveBeenCalled();
  });
});

describe('Plan and usage, when plans are on', () => {
  beforeEach(() => {
    plans.shown = true;
  });

  it('has its tab between the other two', () => {
    renderScreen();
    expect(screen.getAllByRole('tab').map((tab) => tab.textContent)).toEqual([
      'Profile and sign-in',
      'Plan and usage',
      'Notifications',
    ]);
  });

  it('shows the free plan with nothing used yet', () => {
    search.value = 'tab=plan';
    renderScreen();

    expect(screen.getByRole('tab', { name: 'Plan and usage' }).getAttribute('aria-selected')).toBe(
      'true',
    );
    expect(screen.getByText('Usage resets on 1 January')).toBeDefined();
    const meters = screen.getAllByRole('meter');
    expect(meters.map((meter) => meter.getAttribute('aria-valuetext'))).toEqual([
      '0 of 20',
      '0 of 1,000',
      '0 of 50',
      '0 MB of 500 MB',
    ]);
  });

  it('has the Usage limits notification, read-only for now', () => {
    search.value = 'tab=notifications';
    renderScreen({ ...USER, notifyUsage80: false });

    const usage = screen.getByRole('switch', { name: 'Usage limits' });
    expect(usage.getAttribute('aria-checked')).toBe('false');
    expect(usage).toHaveProperty('disabled', true);
  });
});

describe('Notifications', () => {
  it('shows the saved choices, without usage limits: only Import finished can change', () => {
    search.value = 'tab=notifications';
    renderScreen({ ...USER, notifyImportFinished: false });

    expect(screen.getAllByRole('switch')).toHaveLength(2);
    expect(screen.queryByText('Usage limits')).toBeNull();
    expect(screen.getByText('Results emails are coming soon.')).toBeDefined();
    const results = screen.getByRole('switch', { name: 'Results are ready' });
    expect(results.getAttribute('aria-checked')).toBe('true');
    expect(results).toHaveProperty('disabled', true);
    const imports = screen.getByRole('switch', { name: 'Import finished' });
    expect(imports.getAttribute('aria-checked')).toBe('false');
    expect(imports).toHaveProperty('disabled', false);
  });

  it('names the usage email in the note when plans show', () => {
    plans.shown = true;
    search.value = 'tab=notifications';
    renderScreen();
    expect(screen.getByText('Results and usage emails are coming soon.')).toBeDefined();
  });

  it('saves Import finished at once', async () => {
    search.value = 'tab=notifications';
    fetchMock.mockResolvedValueOnce(jsonResponse(200, { ...USER, notifyImportFinished: false }));
    const { ue, container } = renderScreen();

    const imports = screen.getByRole('switch', { name: 'Import finished' });
    await ue.click(imports);

    expect(imports.getAttribute('aria-checked')).toBe('false');
    await waitFor(() => expect(getSession().user?.notifyImportFinished).toBe(false));
    expect(call(0)).toEqual({
      url: '/api/users/me',
      method: 'PATCH',
      body: { notifyImportFinished: false },
    });
    expect(screen.queryByRole('alert')?.textContent ?? '').toBe('');
    await expectAccessible(container);
  });

  it('puts Import finished back and says so when the save fails', async () => {
    search.value = 'tab=notifications';
    fetchMock.mockResolvedValueOnce(errorResponse(500, 'INTERNAL_ERROR', 'Oops.'));
    const { ue } = renderScreen();

    const imports = screen.getByRole('switch', { name: 'Import finished' });
    await ue.click(imports);

    await waitFor(() => expect(imports.getAttribute('aria-checked')).toBe('true'));
    expect(screen.getByRole('alert').textContent).toBe(
      'We couldn’t save your email choice. Try again.',
    );
    expect(getSession().user?.notifyImportFinished).toBe(true);
  });
});
