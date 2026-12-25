// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { errorResponse as error, jsonResponse as json, USER } from '@/test/fixtures';
import { ApiError } from './api';
import { clearSession, setSession } from './auth/session';
import { downloadFile, filenameFromDisposition } from './download';

const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

const fileResponse = (disposition: string | null) =>
  // A string body: jsdom's Blob is not the one Node's Response reads.
  new Response('PK', {
    status: 200,
    headers: {
      'Content-Type': XLSX,
      ...(disposition ? { 'Content-Disposition': disposition } : {}),
    },
  });

describe('filenameFromDisposition', () => {
  it('prefers the UTF-8 filename*', () => {
    expect(
      filenameFromDisposition(
        `attachment; filename="Quiz 2 - Resultats.xlsx"; filename*=UTF-8''Quiz%202%20%E2%80%94%20R%C3%A9sultats.xlsx`,
        'export.xlsx',
      ),
    ).toBe('Quiz 2 — Résultats.xlsx');
  });

  it('falls back to the plain filename', () => {
    expect(filenameFromDisposition('attachment; filename="results.xlsx"', 'export.xlsx')).toBe(
      'results.xlsx',
    );
    expect(filenameFromDisposition('attachment; filename=results.pdf', 'export.pdf')).toBe(
      'results.pdf',
    );
  });

  it('uses the given fallback when there is no name, or a broken one', () => {
    expect(filenameFromDisposition(null, 'export.xlsx')).toBe('export.xlsx');
    expect(filenameFromDisposition('attachment', 'export.xlsx')).toBe('export.xlsx');
    expect(filenameFromDisposition(`attachment; filename*=UTF-8''%E2%80`, 'export.xlsx')).toBe(
      'export.xlsx',
    );
    expect(filenameFromDisposition(null, 'export.pdf')).toBe('export.pdf');
    expect(filenameFromDisposition('attachment; filename=""', 'export.pdf')).toBe('export.pdf');
  });

  it('never keeps a path in the name', () => {
    expect(filenameFromDisposition('attachment; filename="../../evil.xlsx"', 'export.xlsx')).toBe(
      'evil.xlsx',
    );
  });
});

describe('downloadFile', () => {
  const fetchMock = vi.fn<typeof fetch>();
  const createObjectURL = vi.fn((_blob: Blob) => 'blob:export');
  const revokeObjectURL = vi.fn((_url: string) => undefined);
  // jsdom has neither.
  const { createObjectURL: realCreate, revokeObjectURL: realRevoke } = URL;

  beforeEach(() => {
    vi.stubGlobal('fetch', fetchMock);
    URL.createObjectURL = createObjectURL;
    URL.revokeObjectURL = revokeObjectURL;
    setSession({ accessToken: 'old-token', user: USER });
  });
  afterEach(() => {
    fetchMock.mockReset();
    createObjectURL.mockClear();
    revokeObjectURL.mockClear();
    URL.createObjectURL = realCreate;
    URL.revokeObjectURL = realRevoke;
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    clearSession();
  });

  it('fetches with the access token and saves the file under the server’s name', async () => {
    fetchMock.mockResolvedValue(
      fileResponse(`attachment; filename="r.xlsx"; filename*=UTF-8''R%C3%A9sultats.xlsx`),
    );
    const clicked: { href: string; download: string; attached: boolean }[] = [];
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (
      this: HTMLAnchorElement,
    ) {
      clicked.push({ href: this.href, download: this.download, attached: this.isConnected });
    });

    await downloadFile('/api/sessions/1/export.xlsx?tz=UTC', 'export.xlsx');

    expect(fetchMock.mock.calls[0]?.[0]).toBe('/api/sessions/1/export.xlsx?tz=UTC');
    const headers = new Headers(fetchMock.mock.calls[0]?.[1]?.headers);
    expect(headers.get('Authorization')).toBe('Bearer old-token');
    expect(clicked).toEqual([{ href: 'blob:export', download: 'Résultats.xlsx', attached: true }]);
    expect(document.querySelector('a[download]')).toBeNull();
    await vi.waitFor(() => expect(revokeObjectURL).toHaveBeenCalledWith('blob:export'));
  });

  it('refreshes an expired token once, like api()', async () => {
    fetchMock
      .mockResolvedValueOnce(error(401, 'TOKEN_EXPIRED'))
      .mockResolvedValueOnce(json(200, { accessToken: 'new-token', user: USER }))
      .mockResolvedValueOnce(fileResponse(null));
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined);

    await downloadFile('/api/x.xlsx', 'export.xlsx');

    expect(fetchMock.mock.calls[1]?.[0]).toBe('/api/auth/refresh');
    expect(new Headers(fetchMock.mock.calls[2]?.[1]?.headers).get('Authorization')).toBe(
      'Bearer new-token',
    );
  });

  it('saves a PDF under the given fallback when the server sends no name', async () => {
    fetchMock.mockResolvedValue(fileResponse(null));
    const names: string[] = [];
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (
      this: HTMLAnchorElement,
    ) {
      names.push(this.download);
    });

    await downloadFile('/api/sessions/1/export.pdf?tz=UTC', 'export.pdf');

    expect(fetchMock.mock.calls[0]?.[0]).toBe('/api/sessions/1/export.pdf?tz=UTC');
    expect(names).toEqual(['export.pdf']);
  });

  it('throws the API’s error, with its retry time, and saves nothing', async () => {
    fetchMock.mockResolvedValue(
      new Response(JSON.stringify({ error: { code: 'RATE_LIMITED', message: 'Too many.' } }), {
        status: 429,
        headers: { 'Content-Type': 'application/json', 'Retry-After': '30' },
      }),
    );
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click');

    const failure = downloadFile('/api/x.xlsx', 'export.xlsx');
    await expect(failure).rejects.toBeInstanceOf(ApiError);
    await expect(failure).rejects.toMatchObject({
      code: 'RATE_LIMITED',
      status: 429,
      retryAfterSec: 30,
    });
    expect(click).not.toHaveBeenCalled();
    expect(createObjectURL).not.toHaveBeenCalled();
  });
});
