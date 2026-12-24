// @vitest-environment jsdom
import { ERROR_MESSAGES } from '@gradify/shared';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiError, NetworkError } from '@/lib/api';
import { expectAccessible } from '@/test/axe';
import { ExportButtons } from './ExportButtons';

const mocks = vi.hoisted(() => ({
  downloadFile: vi.fn<(path: string) => Promise<void>>(),
  toast: { success: vi.fn(), error: vi.fn() },
}));
vi.mock('@/lib/download', () => ({ downloadFile: mocks.downloadFile }));
vi.mock('sonner', () => ({ toast: mocks.toast }));

const SESSION_ID = '0193b3c4-5d6e-7f80-8a9b-0c1d2e3f4a5b';

afterEach(() => {
  vi.clearAllMocks();
});

const excel = () => screen.getByRole('button', { name: 'Export Excel' });

describe('ExportButtons', () => {
  it('shows Export PDF, not ready yet, and Export Excel', async () => {
    const { container } = render(<ExportButtons sessionId={SESSION_ID} />);

    expect(screen.getByRole('button', { name: 'Export PDF' })).toHaveProperty('disabled', true);
    expect(excel()).toHaveProperty('disabled', false);
    await expectAccessible(container);
  });

  it('downloads the session’s workbook in the teacher’s time zone', async () => {
    mocks.downloadFile.mockResolvedValue();
    const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
    render(<ExportButtons sessionId={SESSION_ID} />);

    await userEvent.click(excel());

    expect(mocks.downloadFile).toHaveBeenCalledExactlyOnceWith(
      `/api/sessions/${SESSION_ID}/export.xlsx?tz=${encodeURIComponent(zone)}`,
    );
    expect(mocks.toast.error).not.toHaveBeenCalled();
  });

  it('is busy, and can’t be pressed again, until the download is done', async () => {
    let finish = () => {};
    mocks.downloadFile.mockReturnValue(
      new Promise<void>((resolve) => {
        finish = resolve;
      }),
    );
    render(<ExportButtons sessionId={SESSION_ID} />);

    await userEvent.click(excel());

    expect(excel()).toHaveProperty('disabled', true);
    expect(excel().getAttribute('aria-busy')).toBe('true');
    await userEvent.click(excel());
    expect(mocks.downloadFile).toHaveBeenCalledTimes(1);

    finish();
    await waitFor(() => expect(excel()).toHaveProperty('disabled', false));
    expect(excel().getAttribute('aria-busy')).toBeNull();
  });

  it('says to wait when too many exports were asked for', async () => {
    mocks.downloadFile.mockRejectedValue(
      new ApiError('RATE_LIMITED', 'Server text.', 429, undefined, 30),
    );
    render(<ExportButtons sessionId={SESSION_ID} />);

    await userEvent.click(excel());

    await waitFor(() =>
      expect(mocks.toast.error).toHaveBeenCalledExactlyOnceWith(ERROR_MESSAGES.RATE_LIMITED),
    );
    expect(excel()).toHaveProperty('disabled', false);
  });

  it('shows the error’s message for any other failure', async () => {
    mocks.downloadFile.mockRejectedValueOnce(new ApiError('NOT_FOUND', 'Not yours.', 404));
    render(<ExportButtons sessionId={SESSION_ID} />);

    await userEvent.click(excel());
    await waitFor(() => expect(mocks.toast.error).toHaveBeenCalledExactlyOnceWith('Not yours.'));

    mocks.downloadFile.mockRejectedValueOnce(new NetworkError());
    await userEvent.click(excel());
    await waitFor(() =>
      expect(mocks.toast.error).toHaveBeenLastCalledWith(new NetworkError().message),
    );
  });
});
