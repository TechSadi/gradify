// @vitest-environment jsdom
import type { StudentSessionInfo } from '@gradify/shared';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { expectAccessible } from '@/test/axe';
import { StartScreen } from './StartScreen';

const calls = vi.hoisted(() => [] as string[]);
vi.mock('@/lib/sound', () => ({ unlock: vi.fn(() => calls.push('unlock')) }));

const INFO: StudentSessionInfo = {
  sessionId: '0193b3c4-5d6e-7f80-8a9b-0000000000a1',
  joinCode: '482913',
  mode: 'scheduled',
  state: 'open',
  examTitle: 'Data Structures — Quiz 3',
  teacherName: 'Dr. A. Ndiaye',
  questionCount: 15,
  timeLimitSec: 900,
  opensAt: null,
  closesAt: null,
  instructions: 'Calculators are allowed.\nShow no notes.',
  monitoring: 'standard',
};

afterEach(() => {
  calls.length = 0;
  vi.clearAllMocks();
});

function renderStart(info: Partial<StudentSessionInfo> = {}, props = {}) {
  const onStart = vi.fn(() => {
    calls.push('start');
  });
  const view = render(
    <StartScreen
      info={{ ...INFO, ...info }}
      onStart={onStart}
      starting={false}
      error={null}
      {...props}
    />,
  );
  return { ...view, onStart };
}

describe('StartScreen', () => {
  it('shows the title, time limit, instructions and monitoring notice, and is accessible', async () => {
    const { container } = renderStart();
    expect(
      screen.getByRole('heading', { level: 1, name: 'Data Structures — Quiz 3' }),
    ).toBeDefined();
    expect(screen.getByText('Time limit: 15 min')).toBeDefined();
    expect(screen.getByRole('heading', { name: 'Instructions' })).toBeDefined();
    const instructions = screen.getByText(/Calculators are allowed\./);
    expect(instructions.textContent).toBe('Calculators are allowed.\nShow no notes.');
    expect(instructions.className).toContain('whitespace-pre-line');
    expect(screen.getByText('Monitored exam · tab changes are recorded')).toBeDefined();
    expect(screen.getByText('The timer starts when you press Start exam.')).toBeDefined();
    await expectAccessible(container);
  });

  it('says when the window closes', () => {
    const closesAt = new Date();
    closesAt.setHours(23, 30, 0, 0);
    renderStart({ closesAt: closesAt.toISOString() });
    expect(screen.getByText('Time limit: 15 min · closes at 23:30')).toBeDefined();
  });

  it('hides the monitoring notice and instructions when there are none', () => {
    renderStart({ monitoring: 'off', instructions: null });
    expect(screen.queryByText('Monitored exam · tab changes are recorded')).toBeNull();
    expect(screen.queryByRole('heading', { name: 'Instructions' })).toBeNull();
  });

  it('unlocks the sound, then starts', async () => {
    const { onStart } = renderStart();
    await userEvent.setup().click(screen.getByRole('button', { name: 'Start exam' }));
    expect(onStart).toHaveBeenCalledTimes(1);
    expect(calls).toEqual(['unlock', 'start']);
  });

  it('shows a failed start and a busy button', () => {
    renderStart({}, { starting: true, error: 'We can’t reach the server.' });
    expect(screen.getByRole('alert').textContent).toContain('We can’t reach the server.');
    const button = screen.getByRole<HTMLButtonElement>('button', { name: 'Start exam' });
    expect(button.disabled).toBe(true);
    expect(button.getAttribute('aria-busy')).toBe('true');
  });
});
