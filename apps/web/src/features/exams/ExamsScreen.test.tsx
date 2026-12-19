// @vitest-environment jsdom
import type { ExamDTO } from '@gradify/shared';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { expectAccessible } from '@/test/axe';
import { errorResponse, EXAM, examWith, jsonResponse } from '@/test/fixtures';
import { renderWithQuery, stubApi } from '@/test/render';
import { ExamsScreen } from './ExamsScreen';

const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock('sonner', () => ({ toast }));

const LIVE = examWith(
  {
    id: '0193b3c4-5d6e-7f80-8a9b-000000000002',
    title: 'Data Structures, Quiz 3',
    course: 'CS 201',
    status: 'live',
    questionCount: 15,
    timeLimitSec: 900,
  },
  { state: 'running', startedAt: '2026-12-09T14:00:00.000Z', joinedCount: 38 },
);

let exams: ExamDTO[];
beforeEach(() => {
  exams = [LIVE, EXAM];
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

const list = () => jsonResponse(200, exams);
const cards = () => screen.findAllByRole('article');
const titles = async () =>
  (await cards()).map((card) => within(card).getByRole('heading').textContent);
const openMenu = async (ue: ReturnType<typeof userEvent.setup>, title: string) => {
  await ue.click(await screen.findByRole('button', { name: `More actions for ${title}` }));
};

describe('ExamsScreen', () => {
  it('shows a card for each exam', async () => {
    stubApi({ 'GET /api/exams': list });
    const { container } = renderWithQuery(<ExamsScreen />);

    expect(screen.getByRole('status').textContent).toBe('Loading your exams…');
    expect(await titles()).toEqual([LIVE.title, EXAM.title]);
    const [live, draft] = await cards();
    expect(live?.textContent).toContain('Live');
    expect(live?.textContent).toContain('CS 201 · Live classroom');
    expect(live?.textContent).toContain('15 questions15 min38 joined');
    expect(within(live!).getByRole('link', { name: 'Open live view' }).getAttribute('href')).toBe(
      `/sessions/${LIVE.session?.id}/live`,
    );
    expect(within(draft!).getByRole('link', { name: EXAM.title }).getAttribute('href')).toBe(
      `/exams/${EXAM.id}/edit`,
    );
    expect(screen.getByText('Sort: Last edited')).toBeDefined();
    await expectAccessible(container);
  });

  it('filters by tab and by text', async () => {
    const ue = userEvent.setup();
    stubApi({ 'GET /api/exams': list });
    renderWithQuery(<ExamsScreen />);
    await cards();

    await ue.click(screen.getByRole('tab', { name: 'Drafts' }));
    expect(await titles()).toEqual([EXAM.title]);

    const search = screen.getByRole('searchbox', { name: 'Search exams or courses' });
    await ue.type(search, 'cs 201');
    expect(screen.getByRole('heading', { name: 'No exams match your search' })).toBeDefined();

    await ue.click(screen.getByRole('tab', { name: 'All' }));
    expect(await titles()).toEqual([LIVE.title]);

    await ue.clear(search);
    await ue.click(screen.getByRole('tab', { name: 'Closed' }));
    expect(screen.getByRole('heading', { name: 'No exams here' })).toBeDefined();
  });

  it('invites a teacher without exams to create one', async () => {
    exams = [];
    stubApi({ 'GET /api/exams': list });
    renderWithQuery(<ExamsScreen />);

    expect(await screen.findByRole('heading', { name: 'No exams yet' })).toBeDefined();
    const panel = screen.getByRole('tabpanel');
    expect(within(panel).getByRole('link', { name: 'New exam' }).getAttribute('href')).toBe(
      '/exams/new',
    );
  });

  it('says what went wrong and tries again', async () => {
    const ue = userEvent.setup();
    let failing = true;
    stubApi({
      'GET /api/exams': () => (failing ? errorResponse(500, 'INTERNAL_ERROR', 'Oops.') : list()),
    });
    renderWithQuery(<ExamsScreen />);

    expect((await screen.findByRole('alert')).textContent).toContain('Oops.');
    failing = false;
    await ue.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await cards()).toHaveLength(2);
  });

  it('duplicates from the card menu', async () => {
    const ue = userEvent.setup();
    const copy: ExamDTO = {
      ...EXAM,
      id: '0193b3c4-5d6e-7f80-8a9b-000000000003',
      title: `${EXAM.title} (copy)`,
    };
    stubApi({
      'GET /api/exams': list,
      [`POST /api/exams/${EXAM.id}/duplicate`]: () => {
        exams = [copy, ...exams];
        return jsonResponse(201, copy);
      },
    });
    renderWithQuery(<ExamsScreen />);

    await openMenu(ue, EXAM.title);
    await ue.click(await screen.findByRole('menuitem', { name: 'Duplicate' }));

    await waitFor(async () => expect(await titles()).toEqual([copy.title, LIVE.title, EXAM.title]));
    expect(toast.success).toHaveBeenCalledWith(`“${copy.title}” created.`);
  });

  it('deletes after a confirmation', async () => {
    const ue = userEvent.setup();
    const { sent } = stubApi({
      'GET /api/exams': list,
      [`DELETE /api/exams/${EXAM.id}`]: () => {
        exams = [LIVE];
        return new Response(null, { status: 204 });
      },
    });
    renderWithQuery(<ExamsScreen />);

    await openMenu(ue, EXAM.title);
    await ue.click(await screen.findByRole('menuitem', { name: 'Delete' }));
    const dialog = await screen.findByRole('dialog', { name: 'Delete this exam?' });
    expect(dialog.textContent).toContain(EXAM.title);
    expect(sent.some(({ route }) => route.startsWith('DELETE'))).toBe(false);
    await ue.click(within(dialog).getByRole('button', { name: 'Delete exam' }));

    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(await titles()).toEqual([LIVE.title]);
    expect(toast.success).toHaveBeenCalledWith('Exam deleted.');
  });

  it('keeps an exam that is in use, and says why', async () => {
    const ue = userEvent.setup();
    const message = 'End the running session before deleting this exam.';
    stubApi({
      'GET /api/exams': list,
      [`DELETE /api/exams/${LIVE.id}`]: () => errorResponse(409, 'EXAM_IN_USE', message),
    });
    renderWithQuery(<ExamsScreen />);

    await openMenu(ue, LIVE.title);
    await ue.click(await screen.findByRole('menuitem', { name: 'Delete' }));
    const dialog = await screen.findByRole('dialog');
    await ue.click(within(dialog).getByRole('button', { name: 'Delete exam' }));
    expect((await within(dialog).findByRole('alert')).textContent).toBe(message);

    await ue.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    expect(await titles()).toEqual([LIVE.title, EXAM.title]);
    await waitFor(() =>
      expect(document.activeElement?.getAttribute('aria-label')).toBe(
        `More actions for ${LIVE.title}`,
      ),
    );

    // The message belongs to that try only.
    await openMenu(ue, EXAM.title);
    await ue.click(await screen.findByRole('menuitem', { name: 'Delete' }));
    expect(within(await screen.findByRole('dialog')).queryByRole('alert')).toBeNull();
  });
});
