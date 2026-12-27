// @vitest-environment jsdom
import type { MonitoringLevel } from '@gradify/shared';
import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AppSocket } from '@/lib/socket';
import { fakePresence } from '@/test/page';
import { useMonitoring } from './useMonitoring';

const toast = vi.hoisted(() => vi.fn());
vi.mock('sonner', () => ({ toast }));

const START = 1_765_000_000_000;
const ATTEMPT_ID = '0193b3c4-5d6e-7f80-8a9b-0000000000d1';
interface Sent {
  type: string;
  at: number;
  durationMs?: number;
}
let page: ReturnType<typeof fakePresence>;

function mount(level: MonitoringLevel) {
  const sent: Sent[] = [];
  const socket = {
    socket: { connected: true, on: vi.fn(), off: vi.fn() },
    emitWithAck: vi.fn(async (_event: string, payload: Sent) => {
      sent.push(payload);
      return { ok: true, data: { violationCount: 1, autoSubmitted: false } };
    }),
  } as unknown as AppSocket;
  const settle = async () => true;
  const onFinalized = vi.fn();
  const view = renderHook(
    (state: { isActive: boolean; isOver: boolean }) =>
      useMonitoring({ attemptId: ATTEMPT_ID, level, socket, settle, onFinalized, ...state }),
    { initialProps: { isActive: true, isOver: false } },
  );
  return { ...view, sent, types: () => sent.map(({ type }) => type) };
}
const wait = (ms = 0) => act(() => vi.advanceTimersByTimeAsync(ms));
/** Whether the page let the event through. */
const fire = (name: string, target: EventTarget = document.body) =>
  target.dispatchEvent(new Event(name, { bubbles: true, cancelable: true }));

beforeEach(() => {
  vi.useFakeTimers({ now: START });
  page = fakePresence();
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.clearAllMocks();
  sessionStorage.clear();
});

describe('useMonitoring', () => {
  it('does nothing at all with Off', async () => {
    const onDocument = vi.spyOn(document, 'addEventListener');
    const onWindow = vi.spyOn(window, 'addEventListener');
    const { sent, result } = mount('off');
    const names = [...onDocument.mock.calls, ...onWindow.mock.calls].map(([name]) => name);
    const watched = ['visibilitychange', 'blur', 'focus', 'pagehide', 'copy', 'cut', 'paste'];
    expect(names.filter((name) => [...watched, 'contextmenu'].includes(name))).toEqual([]);
    page.hide();
    expect(['copy', 'cut', 'paste', 'contextmenu'].map((name) => fire(name))).toEqual([
      true,
      true,
      true,
      true,
    ]);
    act(() => result.current.reportUnsupported());
    await wait(10_000);
    expect(sent).toEqual([]);
    expect(localStorage.length + sessionStorage.length).toBe(0);
    expect(toast).not.toHaveBeenCalled();
  });

  it('blocks copy, cut, paste and right-click, and merges repeats within 1 s', async () => {
    const { sent, types } = mount('standard');
    const input = document.body.appendChild(document.createElement('input'));
    expect(fire('copy', input)).toBe(false);
    expect(fire('cut', input)).toBe(false);
    expect(fire('paste', input)).toBe(false);
    expect(fire('contextmenu', input)).toBe(false);
    await wait(999);
    fire('paste', input);
    await wait();
    expect(types()).toEqual(['copy_blocked', 'paste_blocked', 'context_menu_blocked']);
    await wait(1);
    fire('paste', input);
    await wait();
    expect(sent).toHaveLength(4);
    input.remove();
    // One toast that is shown again, and none for a right-click.
    expect(toast.mock.calls).toEqual(
      Array.from({ length: 5 }, () => [
        'Copy and paste are turned off in this exam.',
        { id: 'copy-paste-off' },
      ]),
    );
  });

  it('reports leaving and coming back', async () => {
    const { sent } = mount('standard');
    page.hide();
    await wait(3_000);
    page.show();
    await wait();
    const event = { attemptId: ATTEMPT_ID, type: 'tab_hidden', at: START };
    expect(sent).toEqual([event, { ...event, durationMs: 3_000 }]);
  });

  it('records nothing while paused, but sends what happened before once resumed', async () => {
    const { sent, types, rerender } = mount('standard');
    page.hide();
    await wait(2_000);
    rerender({ isActive: false, isOver: false });
    await wait(60_000);
    expect(types()).toEqual(['tab_hidden']);
    page.show();
    page.hide();
    page.show();
    // Still blocked, without a record or a toast.
    expect(fire('copy')).toBe(false);
    await wait(10_000);
    rerender({ isActive: true, isOver: false });
    await wait(10_000);
    expect(types()).toEqual(['tab_hidden', 'tab_hidden']);
    // The time paused is not part of it.
    expect(sent[1]!.durationMs).toBe(2_000);
    expect(toast).not.toHaveBeenCalled();
  });

  it('stops for good when the exam is over', async () => {
    const { sent, result, rerender } = mount('strict');
    act(() => result.current.stop('attempt'));
    rerender({ isActive: false, isOver: true });
    page.hide();
    expect(fire('copy')).toBe(true);
    await wait(10_000);
    expect(sent).toEqual([]);
    expect(localStorage.length).toBe(0);
  });

  it('reports a browser without full screen once per attempt', async () => {
    const first = mount('strict');
    act(() => first.result.current.reportUnsupported());
    act(() => first.result.current.reportUnsupported());
    await wait();
    expect(first.types()).toEqual(['fullscreen_unsupported']);
    first.unmount();
    const second = mount('strict');
    act(() => second.result.current.reportUnsupported());
    await wait();
    expect(second.sent).toEqual([]);
  });
});
