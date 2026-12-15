// @vitest-environment jsdom
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { expectAccessible } from '@/test/axe';
import { USER } from '@/test/fixtures';
import { DashboardScreen } from './DashboardScreen';

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(2026, 11, 9, 19, 5));
});
afterEach(() => vi.useRealTimers());

describe('DashboardScreen', () => {
  it('greets the teacher with today’s date', () => {
    render(<DashboardScreen user={{ ...USER, name: 'Dr. Aminata Ndiaye' }} />);

    expect(
      screen.getByRole('heading', { level: 1, name: 'Good evening, Dr. Ndiaye' }),
    ).toBeDefined();
    expect(screen.getByText('Wednesday, 9 December')).toBeDefined();
  });

  it('links Import PDF / Word and New exam to creating an exam', () => {
    render(<DashboardScreen user={USER} />);

    const header = screen.getByRole('banner');
    expect(
      within(header).getByRole('link', { name: 'Import PDF / Word' }).getAttribute('href'),
    ).toBe('/exams/new');
    expect(within(header).getByRole('link', { name: 'New exam' }).getAttribute('href')).toBe(
      '/exams/new',
    );
  });

  it('shows the four stats at zero', () => {
    render(<DashboardScreen user={USER} />);

    const stats = screen.getByRole('list', { name: 'Overview' });
    const items = within(stats).getAllByRole('listitem');
    expect(items.map((item) => item.textContent)).toEqual([
      'Published exams0',
      'Students active now0',
      'Attempts this month0of 1,000',
      'Average score0%',
    ]);
  });

  it('has the exam tabs and an empty state on each', async () => {
    const user = userEvent.setup({ delay: null, advanceTimers: vi.advanceTimersByTime });
    const { container } = render(<DashboardScreen user={USER} />);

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
    expect(screen.getByRole('heading', { name: 'No exams yet' })).toBeDefined();
    expect(screen.queryByRole('table')).toBeNull();

    await user.click(screen.getByRole('tab', { name: 'Closed' }));
    const panel = screen.getByRole('tabpanel');
    expect(within(panel).getByRole('heading', { name: 'No exams yet' })).toBeDefined();
    expect(within(panel).getByRole('link', { name: 'New exam' }).getAttribute('href')).toBe(
      '/exams/new',
    );
    await expectAccessible(container);
  });

  it('shows no LIVE NOW banner while nothing is running', () => {
    render(<DashboardScreen user={USER} />);
    expect(screen.queryByText('LIVE NOW')).toBeNull();
  });
});
