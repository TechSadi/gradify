// @vitest-environment jsdom
import type { DashboardStatsDTO, ExamDTO } from '@gradify/shared';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { expectAccessible } from '@/test/axe';
import { errorResponse, EXAM, examWith, jsonResponse, USER } from '@/test/fixtures';
import { renderWithQuery, stubApi } from '@/test/render';
import { DashboardScreen } from './DashboardScreen';

const push = vi.hoisted(() => vi.fn());
vi.mock('next/navigation', () => ({ useRouter: () => ({ push }) }));

const NO_STATS: DashboardStatsDTO = {
  publishedExams: 0,
  publishedThisWeek: 0,
  activeStudents: 0,
  liveSessions: 0,
  attemptsThisMonth: 0,
  averageScore: null,
  averageScoreChange: null,
};
const CLOSED = examWith(
  {
    id: '0193b3c4-5d6e-7f80-8a9b-000000000002',
    title: 'Data Structures, Quiz 2',
    course: 'CS 201',
    status: 'closed',
    questionCount: 15,
  },
  { endedAt: new Date(2026, 11, 2, 14).toISOString(), attemptCount: 41 },
);

let exams: ExamDTO[];
let stats: DashboardStatsDTO;
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(2026, 11, 9, 19, 5));
  exams = [];
  stats = NO_STATS;
  stubApi({
    'GET /api/exams': () => jsonResponse(200, exams),
    'GET /api/dashboard/stats': () => jsonResponse(200, stats),
  });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

const setup = () => userEvent.setup({ delay: null, advanceTimers: vi.advanceTimersByTime });
const statTexts = () =>
  within(screen.getByRole('list', { name: 'Overview' }))
    .getAllByRole('listitem')
    .map((item) => item.textContent);

describe('DashboardScreen', () => {
  it('greets the teacher with today’s date', () => {
    renderWithQuery(<DashboardScreen user={{ ...USER, name: 'Dr. Aminata Ndiaye' }} />);

    expect(
      screen.getByRole('heading', { level: 1, name: 'Good evening, Dr. Ndiaye' }),
    ).toBeDefined();
    expect(screen.getByText('Wednesday, 9 December')).toBeDefined();
  });

  it('links Import PDF / Word and New exam to creating an exam', () => {
    renderWithQuery(<DashboardScreen user={USER} />);

    const header = screen.getByRole('banner');
    expect(
      within(header).getByRole('link', { name: 'Import PDF / Word' }).getAttribute('href'),
    ).toBe('/exams/new');
    expect(within(header).getByRole('link', { name: 'New exam' }).getAttribute('href')).toBe(
      '/exams/new',
    );
  });

  it('shows the stats of a new teacher, without an average', async () => {
    renderWithQuery(<DashboardScreen user={USER} />);

    await waitFor(() =>
      expect(statTexts()).toEqual([
        'Published exams0',
        'Students active now0',
        'Attempts this month0of 1,000',
        'Average score—',
      ]),
    );
  });

  it('shows the stats with their trends', async () => {
    stats = {
      publishedExams: 8,
      publishedThisWeek: 2,
      activeStudents: 38,
      liveSessions: 1,
      attemptsThisMonth: 412,
      averageScore: 71,
      averageScoreChange: 4,
    };
    renderWithQuery(<DashboardScreen user={USER} />);

    await waitFor(() =>
      expect(statTexts()).toEqual([
        'Published exams8+2 this week',
        'Students active now381 live session',
        'Attempts this month412of 1,000',
        'Average score71%+4 pts',
      ]),
    );
  });

  it.each([
    [-3, '71%−3 pts'],
    [1, '71%+1 pt'],
    [0, '71%'],
  ])('writes an average that moved by %i', async (averageScoreChange, expected) => {
    stats = { ...NO_STATS, averageScore: 71, averageScoreChange };
    renderWithQuery(<DashboardScreen user={USER} />);

    await waitFor(() => expect(statTexts()[3]).toBe(`Average score${expected}`));
  });

  it('lists the exams in a table and filters them', async () => {
    const ue = setup();
    exams = [{ ...EXAM, updatedAt: new Date(2026, 11, 9, 17).toISOString() }, CLOSED];
    const { container } = renderWithQuery(<DashboardScreen user={USER} />);

    const table = await screen.findByRole('table');
    const rows = () =>
      within(screen.getByRole('table'))
        .getAllByRole('row')
        .map((row) => [...row.children].map((cell) => cell.textContent));
    expect(rows()).toEqual([
      ['Exam', 'Mode', 'Status', 'Questions', 'Attempts', 'Date'],
      [`${EXAM.title}CHEM 210`, 'Not set', 'Draft', '12', '—', 'Edited 2 h ago'],
      [`${CLOSED.title}CS 201`, 'Live classroom', 'Closed', '15', '41', '2 Dec'],
    ]);
    expect(within(table).getByRole('link', { name: EXAM.title }).getAttribute('href')).toBe(
      `/exams/${EXAM.id}/edit`,
    );
    await expectAccessible(container);

    await ue.click(screen.getByRole('tab', { name: 'Closed' }));
    expect(rows().slice(1)).toHaveLength(1);
    await ue.click(screen.getByRole('tab', { name: 'Live' }));
    expect(screen.getByRole('heading', { name: 'No exams here' })).toBeDefined();
  });

  it('opens an exam from anywhere on its row', async () => {
    const ue = setup();
    exams = [EXAM];
    renderWithQuery(<DashboardScreen user={USER} />);

    await ue.click(await screen.findByText('Not set'));

    expect(push).toHaveBeenCalledWith(`/exams/${EXAM.id}/edit`);
  });

  it('has the exam tabs and an empty state on each', async () => {
    const user = setup();
    const { container } = renderWithQuery(<DashboardScreen user={USER} />);

    expect(screen.getByRole('heading', { level: 2, name: 'Exams' })).toBeDefined();
    const tabs = within(screen.getByRole('tablist', { name: 'Filter exams' })).getAllByRole('tab');
    expect(tabs.map((tab) => tab.textContent)).toEqual([
      'All',
      'Drafts',
      'Scheduled',
      'Live',
      'Closed',
    ]);
    expect(tabs[0]?.getAttribute('aria-selected')).toBe('true');
    expect(await screen.findByRole('heading', { name: 'No exams yet' })).toBeDefined();
    expect(screen.queryByRole('table')).toBeNull();

    await user.click(screen.getByRole('tab', { name: 'Closed' }));
    const panel = screen.getByRole('tabpanel');
    expect(within(panel).getByRole('heading', { name: 'No exams yet' })).toBeDefined();
    expect(within(panel).getByRole('link', { name: 'New exam' }).getAttribute('href')).toBe(
      '/exams/new',
    );
    await expectAccessible(container);
  });

  it('tries again when the numbers or the exams can’t be loaded', async () => {
    const ue = setup();
    const fail = () => errorResponse(500, 'INTERNAL_ERROR', 'Something went wrong.');
    stubApi({ 'GET /api/exams': fail, 'GET /api/dashboard/stats': fail });
    renderWithQuery(<DashboardScreen user={USER} />);
    expect(await screen.findByText('We couldn’t load your numbers.')).toBeDefined();
    expect(await screen.findByText('We couldn’t load your exams')).toBeDefined();

    stubApi({
      'GET /api/exams': () => jsonResponse(200, [EXAM]),
      'GET /api/dashboard/stats': () => jsonResponse(200, { ...NO_STATS, publishedExams: 5 }),
    });
    for (const button of screen.getAllByRole('button', { name: 'Try again' })) {
      await ue.click(button);
    }

    expect(await screen.findByRole('link', { name: EXAM.title })).toBeDefined();
    await waitFor(() => expect(statTexts()[0]).toBe('Published exams5'));
  });

  it('shows no LIVE NOW banner while nothing is running', () => {
    renderWithQuery(<DashboardScreen user={USER} />);
    expect(screen.queryByText('LIVE NOW')).toBeNull();
  });
});
