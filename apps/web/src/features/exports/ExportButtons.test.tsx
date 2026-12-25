// @vitest-environment jsdom
import { ERROR_MESSAGES } from '@gradify/shared';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiError, NetworkError } from '@/lib/api';
import { expectAccessible } from '@/test/axe';
import { ExportButtons } from './ExportButtons';

const mocks = vi.hoisted(() => ({
  downloadFile: vi.fn<(path: string, fallbackName: string) => Promise<void>>(),
  toast: { success: vi.fn(), error: vi.fn() },
}));
vi.mock('@/lib/download', () => ({ downloadFile: mocks.downloadFile }));
vi.mock('sonner', () => ({ toast: mocks.toast }));

const SESSION_ID = '0193b3c4-5d6e-7f80-8a9b-0c1d2e3f4a5b';

afterEach(() => {
  vi.clearAllMocks();
});

const pdf = () => screen.getByRole('button', { name: 'Export PDF' });
const excel = () => screen.getByRole('button', { name: 'Export Excel' });
const zone = () => Intl.DateTimeFormat().resolvedOptions().timeZone;

/** A download that stays pending until `finish` is called. */
function pendingDownload() {
  let finish = () => {};
  mocks.downloadFile.mockReturnValueOnce(
    new Promise<void>((resolve) => {
      finish = resolve;
    }),
  );
  return () => finish();
}

describe('ExportButtons', () => {
  it.each(['accent', 'plain'] as const)(
    'shows Export PDF and Export Excel, both ready (%s look)',
    async (look) => {
      const { container } = render(<ExportButtons sessionId={SESSION_ID} look={look} />);

      expect(pdf()).toHaveProperty('disabled', false);
      expect(excel()).toHaveProperty('disabled', false);
      await expectAccessible(container);
    },
  );

  it('downloads the session’s workbook in the teacher’s time zone', async () => {
    mocks.downloadFile.mockResolvedValue();
    render(<ExportButtons sessionId={SESSION_ID} />);

    await userEvent.click(excel());

    expect(mocks.downloadFile).toHaveBeenCalledExactlyOnceWith(
      `/api/sessions/${SESSION_ID}/export.xlsx?tz=${encodeURIComponent(zone())}`,
      'export.xlsx',
    );
    expect(mocks.toast.error).not.toHaveBeenCalled();
  });

  it('downloads the session’s results report in the teacher’s time zone', async () => {
    mocks.downloadFile.mockResolvedValue();
    render(<ExportButtons sessionId={SESSION_ID} />);

    await userEvent.click(pdf());

    expect(mocks.downloadFile).toHaveBeenCalledExactlyOnceWith(
      `/api/sessions/${SESSION_ID}/export.pdf?tz=${encodeURIComponent(zone())}`,
      'export.pdf',
    );
    expect(mocks.toast.error).not.toHaveBeenCalled();
  });

  it.each([['Etc/Unknown'], [undefined]])(
    'leaves the time zone out when the browser doesn’t know it (%s), so the server uses UTC',
    async (unknown) => {
      mocks.downloadFile.mockResolvedValue();
      const resolved = Intl.DateTimeFormat().resolvedOptions();
      const spy = vi
        .spyOn(Intl.DateTimeFormat.prototype, 'resolvedOptions')
        .mockReturnValue({ ...resolved, timeZone: unknown as unknown as string });
      try {
        render(<ExportButtons sessionId={SESSION_ID} />);

        await userEvent.click(excel());

        expect(mocks.downloadFile).toHaveBeenCalledExactlyOnceWith(
          `/api/sessions/${SESSION_ID}/export.xlsx`,
          'export.xlsx',
        );
      } finally {
        spy.mockRestore();
      }
    },
  );

  it.each([
    ['Export Excel', excel],
    ['Export PDF', pdf],
  ])('%s is busy, and can’t be pressed again, until the download is done', async (_, button) => {
    const finish = pendingDownload();
    render(<ExportButtons sessionId={SESSION_ID} />);

    await userEvent.click(button());

    expect(button()).toHaveProperty('disabled', true);
    expect(button().getAttribute('aria-busy')).toBe('true');
    expect(button().querySelector('svg.animate-spin')).not.toBeNull();
    await userEvent.click(button());
    expect(mocks.downloadFile).toHaveBeenCalledTimes(1);

    finish();
    await waitFor(() => expect(button()).toHaveProperty('disabled', false));
    expect(button().getAttribute('aria-busy')).toBeNull();
    expect(button().querySelector('svg.animate-spin')).toBeNull();
  });

  it('a double click starts one PDF download', async () => {
    const finish = pendingDownload();
    render(<ExportButtons sessionId={SESSION_ID} />);

    await userEvent.dblClick(pdf());

    expect(mocks.downloadFile).toHaveBeenCalledTimes(1);
    finish();
    await waitFor(() => expect(pdf()).toHaveProperty('disabled', false));
  });

  it('keeps each button’s busy state to itself', async () => {
    const finishPdf = pendingDownload();
    render(<ExportButtons sessionId={SESSION_ID} />);

    await userEvent.click(pdf());

    expect(pdf().getAttribute('aria-busy')).toBe('true');
    expect(excel()).toHaveProperty('disabled', false);
    expect(excel().getAttribute('aria-busy')).toBeNull();

    mocks.downloadFile.mockResolvedValueOnce();
    await userEvent.click(excel());
    expect(mocks.downloadFile).toHaveBeenLastCalledWith(
      expect.stringContaining('/export.xlsx?tz='),
      'export.xlsx',
    );
    expect(pdf().getAttribute('aria-busy')).toBe('true');

    finishPdf();
    await waitFor(() => expect(pdf()).toHaveProperty('disabled', false));
  });

  it.each([
    ['Export Excel', excel],
    ['Export PDF', pdf],
  ])('%s says to wait when too many exports were asked for', async (_, button) => {
    mocks.downloadFile.mockRejectedValue(
      new ApiError('RATE_LIMITED', 'Server text.', 429, undefined, 30),
    );
    render(<ExportButtons sessionId={SESSION_ID} />);

    await userEvent.click(button());

    await waitFor(() =>
      expect(mocks.toast.error).toHaveBeenCalledExactlyOnceWith(ERROR_MESSAGES.RATE_LIMITED),
    );
    expect(button()).toHaveProperty('disabled', false);
  });

  it.each([
    ['Export Excel', excel],
    ['Export PDF', pdf],
  ])('%s shows the error’s message for any other failure', async (_, button) => {
    mocks.downloadFile.mockRejectedValueOnce(new ApiError('NOT_FOUND', 'Not yours.', 404));
    render(<ExportButtons sessionId={SESSION_ID} />);

    await userEvent.click(button());
    await waitFor(() => expect(mocks.toast.error).toHaveBeenCalledExactlyOnceWith('Not yours.'));

    mocks.downloadFile.mockRejectedValueOnce(new NetworkError());
    await userEvent.click(button());
    await waitFor(() =>
      expect(mocks.toast.error).toHaveBeenLastCalledWith(new NetworkError().message),
    );
  });
});
