// @vitest-environment jsdom
import type { ParticipantDetails } from '@gradify/shared';
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeTeacherSocket } from '@/features/sessions/socketFake';
import { expectAccessible } from '@/test/axe';
import { errorResponse, jsonResponse } from '@/test/fixtures';
import { renderWithQuery, stubApi } from '@/test/render';
import { SubmissionsScreen } from './SubmissionsScreen';
import {
  AMINATA,
  AWA,
  ENDED,
  MODOU,
  participantId,
  SESSION_ID,
  STUDENTS,
} from './submissionsFixtures';

const mocks = vi.hoisted(() => ({
  replace: vi.fn(),
  push: vi.fn(),
  search: { value: '' },
  createSocket: vi.fn(),
}));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: mocks.push, replace: mocks.replace }),
  useSearchParams: () => new URLSearchParams(mocks.search.value),
}));
vi.mock('@/lib/socket', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/socket')>()),
  createSocket: mocks.createSocket,
}));

const RESULTS_ROUTE = `GET /api/sessions/${SESSION_ID}/results`;
const STUDENTS_ROUTE = `GET /api/sessions/${SESSION_ID}/students`;
const detailsRoute = (pid: string) => `GET /api/sessions/${SESSION_ID}/participants/${pid}`;
const PAGE = `/sessions/${SESSION_ID}/submissions`;

beforeEach(() => {
  mocks.createSocket.mockReturnValue(fakeTeacherSocket().app);
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

/** Loads the page at ?student=…, as a direct visit does. The list never loads unless asked. */
function openAt(
  pid: string,
  details: () => Response | Promise<Response>,
  { listLoads = true, search = '' }: { listLoads?: boolean; search?: string } = {},
) {
  mocks.search.value = `${search}${search ? '&' : ''}student=${pid}`;
  const never = () => new Promise<Response>(() => {});
  stubApi({
    [RESULTS_ROUTE]: listLoads ? () => jsonResponse(200, ENDED) : never,
    [STUDENTS_ROUTE]: listLoads ? () => jsonResponse(200, STUDENTS) : never,
    [detailsRoute(pid)]: details,
  });
  return renderWithQuery(<SubmissionsScreen sessionId={SESSION_ID} />);
}

const answered = (details: ParticipantDetails) => () => jsonResponse(200, details);

/** "Started" → "14:01": the value next to a label in the pop-up. */
const valueOf = (dialog: HTMLElement, label: string) =>
  within(dialog).getByText(label, { selector: 'dt' }).nextElementSibling?.textContent;

describe('StudentDetailsDialog', () => {
  it('opens from the address alone, before the list has loaded', async () => {
    openAt(AMINATA.participantId, answered(AMINATA), { listLoads: false });
    const dialog = await screen.findByRole('dialog', { name: 'Student details' });
    expect(await within(dialog).findByText('Aminata Diallo')).toBeDefined();
  });

  it('shows everything the mockup shows for Aminata', async () => {
    openAt(AMINATA.participantId, answered(AMINATA));
    const dialog = await screen.findByRole('dialog', { name: 'Student details' });
    await within(dialog).findByText('Aminata Diallo');

    expect(within(dialog).getByText('AD')).toBeDefined();
    expect(within(dialog).getByText('Guest · joined with code 482 913')).toBeDefined();
    expect(within(dialog).getByText('Marks').nextElementSibling?.textContent).toBe('13 / 15 · 87%');
    expect(valueOf(dialog, 'Started')).toBe('14:01');
    expect(valueOf(dialog, 'Submitted')).toBe('14:12');
    expect(valueOf(dialog, 'Time taken')).toBe('11 min 28 s');
    expect(valueOf(dialog, 'How it ended')).toBe('Submitted');
    expect(valueOf(dialog, 'Rank')).toBe('4 of 38');

    expect(within(dialog).getByRole('heading', { name: 'Monitoring flags (2)' })).toBeDefined();
    const flags = within(dialog).getAllByRole('listitem');
    expect(flags.map((flag) => flag.textContent)).toEqual([
      'Left the exam tab14:05 · 9 s',
      'Exited full screen14:09 · 4 s',
    ]);
    expect(
      within(dialog).getByText('Flags are signals, not proof. Review them before taking action.'),
    ).toBeDefined();
    expect(within(dialog).getByRole('button', { name: 'Close' })).toBeDefined();
    await expectAccessible(dialog);
  });

  it('says how a time-up attempt ended, and that a clean one had no events', async () => {
    openAt(AWA.participantId, answered(AWA));
    const dialog = await screen.findByRole('dialog', { name: 'Student details' });
    await within(dialog).findByText('Awa Ba');

    expect(valueOf(dialog, 'How it ended')).toBe('Time ran out (auto-submitted)');
    expect(valueOf(dialog, 'Time taken')).toBe('15 min 00 s');
    expect(within(dialog).getByRole('heading', { name: 'Monitoring flags (0)' })).toBeDefined();
    expect(
      within(dialog).getByText('No monitoring events. Stayed in the exam the whole time.'),
    ).toBeDefined();
    expect(within(dialog).queryByRole('listitem')).toBeNull();
    expect(within(dialog).queryByText(/Flags are signals/)).toBeNull();
  });

  it('shows dashes for a student who hasn’t submitted', async () => {
    openAt(MODOU.participantId, answered(MODOU));
    const dialog = await screen.findByRole('dialog', { name: 'Student details' });
    await within(dialog).findByText('Modou Fall');

    expect(within(dialog).getByText('Marks').nextElementSibling?.textContent).toBe('—');
    for (const label of ['Started', 'Submitted', 'Time taken', 'How it ended', 'Rank']) {
      expect(valueOf(dialog, label)).toBe('—');
    }
  });

  it('says the student isn’t in this session for an unknown or invalid id', async () => {
    openAt(participantId(99), () => errorResponse(404, 'NOT_FOUND'));
    const dialog = await screen.findByRole('dialog', { name: 'Student details' });
    expect(
      await within(dialog).findByRole('heading', { name: 'We couldn’t find that.' }),
    ).toBeDefined();
    expect(within(dialog).getByText('This student isn’t in this session.')).toBeDefined();
    await expectAccessible(dialog);
  });

  it('treats an id that can’t be one as not found', async () => {
    openAt('not-a-uuid', () => errorResponse(400, 'VALIDATION_ERROR'));
    const dialog = await screen.findByRole('dialog', { name: 'Student details' });
    expect(await within(dialog).findByText('This student isn’t in this session.')).toBeDefined();
  });

  it('offers to try again when the details fail to load', async () => {
    const user = userEvent.setup();
    let fail = true;
    openAt(AMINATA.participantId, () =>
      fail ? errorResponse(500, 'INTERNAL', 'Something went wrong.') : jsonResponse(200, AMINATA),
    );
    const dialog = await screen.findByRole('dialog', { name: 'Student details' });
    expect(await within(dialog).findByText('Something went wrong.')).toBeDefined();

    fail = false;
    await user.click(within(dialog).getByRole('button', { name: 'Try again' }));
    expect(await within(dialog).findByText('Aminata Diallo')).toBeDefined();
  });

  it('closes with Esc by taking only the student out of the address', async () => {
    const user = userEvent.setup();
    openAt(AMINATA.participantId, answered(AMINATA), { search: 'from=results' });
    const dialog = await screen.findByRole('dialog', { name: 'Student details' });
    await within(dialog).findByText('Aminata Diallo');

    await user.keyboard('{Escape}');
    expect(mocks.replace).toHaveBeenCalledWith(`${PAGE}?from=results`, { scroll: false });
  });

  it('closes with the × button', async () => {
    const user = userEvent.setup();
    openAt(AMINATA.participantId, answered(AMINATA));
    const dialog = await screen.findByRole('dialog', { name: 'Student details' });

    await user.click(within(dialog).getByRole('button', { name: 'Close' }));
    expect(mocks.replace).toHaveBeenCalledWith(PAGE, { scroll: false });
  });
});
