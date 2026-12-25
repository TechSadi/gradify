// @vitest-environment jsdom
import { screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { expectAccessible } from '@/test/axe';
import { errorResponse, jsonResponse } from '@/test/fixtures';
import { renderWithQuery, stubApi } from '@/test/render';
import { ONE_SESSION, SESSION_ID, TRENDS } from './resultsFixtures';
import { SessionTrends } from './SessionTrends';

const ROUTE = `GET /api/sessions/${SESSION_ID}/trends`;

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('SessionTrends', () => {
  it('compares the sessions of the exam, marking this one', async () => {
    stubApi({ [ROUTE]: () => jsonResponse(200, TRENDS) });
    const { container } = renderWithQuery(<SessionTrends sessionId={SESSION_ID} />);

    expect(await screen.findByRole('heading', { level: 2, name: 'Across sessions' })).toBeDefined();
    expect(screen.getByText('Average and median score of each session of this exam')).toBeDefined();
    const table = screen.getByRole('table');
    expect(
      within(table)
        .getAllByRole('columnheader')
        .map((th) => th.textContent),
    ).toEqual(['Session', 'Version', 'Submitted', 'Average', 'Median']);
    const rows = within(table).getAllByRole('row').slice(1);
    const cells = rows.map((row) =>
      within(row)
        .getAllByRole('cell')
        .map((cell) => cell.textContent),
    );
    expect(cells.map((row) => row.slice(1))).toEqual([
      ['3', '41', '71%', '73%'],
      ['2', '36', '64%', '66%'],
      ['2', '0', '—', '—'],
    ]);
    expect(cells[0]?.[0]).toMatch(/^2 Dec, \d\d:\d\dThis session$/);
    expect(cells[1]?.[0]).toMatch(/^18 Nov, \d\d:\d\d$/);
    expect(rows[0]?.getAttribute('aria-current')).toBe('true');
    await expectAccessible(container);
  });

  it('shows nothing for an exam run once', async () => {
    const { sent } = stubApi({ [ROUTE]: () => jsonResponse(200, ONE_SESSION) });
    const { container } = renderWithQuery(<SessionTrends sessionId={SESSION_ID} />);
    await vi.waitFor(() => expect(sent).toHaveLength(1));
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(container.textContent).toBe('');
  });

  it('shows nothing when the comparison could not be loaded', async () => {
    const { sent } = stubApi({ [ROUTE]: () => errorResponse(500, 'INTERNAL_ERROR') });
    const { container } = renderWithQuery(<SessionTrends sessionId={SESSION_ID} />);
    await vi.waitFor(() => expect(sent).toHaveLength(1));
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(container.textContent).toBe('');
  });
});
