// @vitest-environment jsdom
import type { TimelineEvent } from '@gradify/shared';
import { render, screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { expectAccessible } from '@/test/axe';
import { MonitoringTimeline } from './MonitoringTimeline';
import { localIso } from './submissionsFixtures';

const NOTE = 'Flags are signals, not proof. Review them before taking action.';
const CLEAN = 'No monitoring events. Stayed in the exam the whole time.';
const OFF = 'Monitoring was off for this exam.';
const INCOMPLETE = 'This list is incomplete: only the first 500 monitoring events are kept.';

const event = (
  type: TimelineEvent['type'],
  minute: number,
  durationMs: number | null = null,
): TimelineEvent => ({ type, at: localIso(14, minute), durationMs });

const show = (
  events: TimelineEvent[],
  flagCount: number,
  monitoring: 'off' | 'standard' | 'strict' = 'strict',
) => render(<MonitoringTimeline monitoring={monitoring} flagCount={flagCount} events={events} />);

const heading = (count: number) =>
  screen.getByRole('heading', { level: 3, name: `Monitoring flags (${count})` });
const rows = () => within(screen.getByRole('list')).getAllByRole('listitem');

describe('MonitoringTimeline', () => {
  it('lists every type in order, and groups repeats that are not flags', async () => {
    const { container } = show(
      [
        event('fullscreen_unsupported', 1),
        event('tab_hidden', 2, 9_000),
        event('window_blur', 3, 4_000),
        event('fullscreen_exit', 4),
        event('multiple_devices', 5),
        event('paste_blocked', 5),
        event('paste_blocked', 6),
        event('paste_blocked', 7),
        event('paste_blocked', 8),
        event('copy_blocked', 9),
        event('context_menu_blocked', 10),
      ],
      4,
    );
    expect(heading(4).className).toContain('text-amber-text');
    expect(screen.getByRole('list').tagName).toBe('OL');
    expect(rows().map((row) => row.textContent)).toEqual([
      'No full screen14:01',
      'Left the exam tab14:02 · 9 s',
      'Left the exam window14:03 · 4 s',
      'Exited full screen14:04',
      'Another device14:05',
      'Tried to paste · 4 times14:05–14:08',
      'Tried to copy14:09',
      'Opened the menu14:10',
    ]);
    expect(screen.getByText(NOTE)).toBeDefined();
    expect(screen.queryByText(INCOMPLETE)).toBeNull();
    await expectAccessible(container);
  });

  it('marks flags with an icon as well as amber, and nothing else', () => {
    show([event('multiple_devices', 5), event('paste_blocked', 6)], 1);
    const [flag, other] = rows() as [HTMLElement, HTMLElement];
    expect(flag.className).toContain('bg-amber-soft');
    expect(within(flag).getByRole('img', { name: 'Flag' })).toBeDefined();
    expect(other.className).toContain('bg-surface');
    expect(within(other).queryByRole('img')).toBeNull();
  });

  it('counts no flags when only other events were recorded, and still shows the note', () => {
    show([event('paste_blocked', 5)], 0);
    expect(heading(0).className).not.toContain('text-amber-text');
    expect(rows()).toHaveLength(1);
    expect(screen.getByText(NOTE)).toBeDefined();
    expect(screen.queryByText(CLEAN)).toBeNull();
  });

  it('says a student without events stayed in the exam', () => {
    show([], 0);
    expect(heading(0)).toBeDefined();
    expect(screen.getByText(CLEAN).className).toContain('text-success-text');
    expect(screen.queryByRole('list')).toBeNull();
    expect(screen.queryByText(NOTE)).toBeNull();
  });

  it('says monitoring was off instead of calling the student clean', () => {
    show([], 0, 'off');
    expect(screen.getByText(OFF).className).toContain('text-muted-foreground');
    expect(screen.queryByText(CLEAN)).toBeNull();
    expect(screen.queryByText(NOTE)).toBeNull();
  });

  it('says so when fewer flags are listed than counted', () => {
    show([event('tab_hidden', 5), event('paste_blocked', 6)], 3);
    expect(heading(3)).toBeDefined();
    expect(rows()).toHaveLength(2);
    expect(screen.getByText(INCOMPLETE)).toBeDefined();
  });

  it('never calls a student with counted flags clean, even with an empty list', () => {
    show([], 2);
    expect(screen.queryByText(CLEAN)).toBeNull();
    expect(screen.queryByRole('list')).toBeNull();
    expect(screen.getByText(INCOMPLETE)).toBeDefined();
    expect(screen.getByText(NOTE)).toBeDefined();
  });
});
