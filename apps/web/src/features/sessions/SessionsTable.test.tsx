// @vitest-environment jsdom
import { screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { expectAccessible } from '@/test/axe';
import { renderWithQuery } from '@/test/render';
import { LOBBY, NOW, OPEN, PAST_LIVE, RUNNING } from './sessionFixtures';
import { SessionsTable } from './SessionsTable';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
}));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  vi.setSystemTime(NOW);
});
afterEach(() => {
  vi.useRealTimers();
  vi.clearAllMocks();
});

const actionsOf = () =>
  within(screen.getByRole('table'))
    .getAllByRole('row')
    .slice(1)
    .map((row) => row.lastElementChild?.textContent);

describe('SessionsTable', () => {
  it('keeps Copy link and Run again on the sessions page', () => {
    renderWithQuery(<SessionsTable sessions={[RUNNING, PAST_LIVE]} />);

    expect(actionsOf()).toEqual(['Copy linkOpen live view', 'Run againView results']);
  });

  it('only links to the results in the analytics variant', async () => {
    const { container } = renderWithQuery(
      <SessionsTable sessions={[RUNNING, LOBBY, OPEN, PAST_LIVE]} variant="analytics" />,
    );

    expect(screen.getByRole('region', { name: 'Sessions table' })).toBeDefined();
    const table = screen.getByRole('table');
    expect(
      within(table)
        .getAllByRole('columnheader')
        .map((cell) => cell.textContent),
    ).toEqual(['Exam', 'Type', 'When', 'Code', 'Students', 'Actions']);
    expect(actionsOf()).toEqual(['View results', 'View results', 'View results', 'View results']);
    expect(
      within(table)
        .getAllByRole('link', { name: 'View results' })
        .map((link) => link.getAttribute('href')),
    ).toEqual([
      `/sessions/${RUNNING.id}/results`,
      `/sessions/${LOBBY.id}/results`,
      `/sessions/${OPEN.id}/results`,
      `/sessions/${PAST_LIVE.id}/results`,
    ]);
    expect(screen.queryByRole('button', { name: 'Copy link' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Run again' })).toBeNull();
    expect(screen.queryByRole('link', { name: 'Open live view' })).toBeNull();

    vi.useRealTimers();
    await expectAccessible(container);
  });
});
