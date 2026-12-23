// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeTeacherSocket } from '@/features/sessions/socketFake';
import { EXAM, jsonResponse } from '@/test/fixtures';
import { stubApi } from '@/test/render';
import { importJobKey, useImportJob } from './api';
import { job, JOB_ID, JOB_PATH } from './importFixtures';
import { useImportUpdates } from './useImportUpdates';

const mocks = vi.hoisted(() => ({ createSocket: vi.fn() }));
vi.mock('@/lib/socket', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/socket')>()),
  createSocket: mocks.createSocket,
}));

let client: QueryClient;
const wrapper = ({ children }: { children: ReactNode }) => (
  <QueryClientProvider client={client}>{children}</QueryClientProvider>
);
const useBoth = () => {
  const query = useImportJob(JOB_ID);
  const status = query.data?.status;
  useImportUpdates(JOB_ID, status === 'queued' || status === 'processing');
  return query;
};

let fake: ReturnType<typeof fakeTeacherSocket>;
beforeEach(() => {
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  fake = fakeTeacherSocket();
  mocks.createSocket.mockReturnValue(fake.app);
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

const gets = (sent: { route: string }[]) =>
  sent.filter((call) => call.route === `GET ${JOB_PATH}`).length;

const progress = (overrides: Record<string, unknown> = {}) => ({
  jobId: JOB_ID,
  examId: EXAM.id,
  stage: 'matching_key',
  progress: 85,
  ...overrides,
});

describe('useImportUpdates', () => {
  it('opens one teacher socket while the job runs and closes it on the way out', async () => {
    stubApi({ [`GET ${JOB_PATH}`]: () => jsonResponse(200, job()) });
    const { result, unmount } = renderHook(useBoth, { wrapper });
    await waitFor(() => expect(result.current.data).toBeDefined());

    expect(mocks.createSocket).toHaveBeenCalledTimes(1);
    expect(mocks.createSocket).toHaveBeenCalledWith({ kind: 'teacher' });
    unmount();
    expect(fake.close).toHaveBeenCalled();
    expect(fake.listeners('import:progress')).toBe(0);
    expect(fake.listeners('import:done')).toBe(0);
  });

  it('opens no socket for a job that has finished', async () => {
    stubApi({ [`GET ${JOB_PATH}`]: () => jsonResponse(200, job({ status: 'review' })) });
    const { result } = renderHook(useBoth, { wrapper });
    await waitFor(() => expect(result.current.data).toBeDefined());
    expect(mocks.createSocket).not.toHaveBeenCalled();
  });

  it('writes import:progress for this job into the cache, and ignores other jobs', async () => {
    stubApi({ [`GET ${JOB_PATH}`]: () => jsonResponse(200, job({ scanned: false })) });
    const { result } = renderHook(useBoth, { wrapper });
    await waitFor(() => expect(result.current.data).toBeDefined());

    await fake.send('import:progress', progress({ jobId: '0193b3c4-0000-7000-8000-000000000000' }));
    expect(client.getQueryData(importJobKey(JOB_ID))).toMatchObject({ progress: 68 });

    await fake.send('import:progress', progress({ stage: 'ocr', progress: 40, pageCount: 6 }));
    await waitFor(() =>
      expect(result.current.data).toMatchObject({
        status: 'processing',
        stage: 'ocr',
        progress: 40,
        pageCount: 6,
        scanned: true,
      }),
    );

    await fake.send('import:progress', progress());
    await waitFor(() =>
      expect(result.current.data).toMatchObject({ stage: 'matching_key', progress: 85 }),
    );
  });

  it('moves a queued job to processing on its first progress event', async () => {
    stubApi({
      [`GET ${JOB_PATH}`]: () =>
        jsonResponse(200, job({ status: 'queued', stage: null, progress: 0 })),
    });
    const { result } = renderHook(useBoth, { wrapper });
    await waitFor(() => expect(result.current.data).toBeDefined());

    await fake.send('import:progress', progress({ stage: 'reading', progress: 5 }));
    await waitFor(() =>
      expect(result.current.data).toMatchObject({ status: 'processing', stage: 'reading' }),
    );
  });

  it('shows import:done at once, then fetches the job for the rest', async () => {
    let answer = job();
    const { sent } = stubApi({ [`GET ${JOB_PATH}`]: () => jsonResponse(200, answer) });
    const { result } = renderHook(useBoth, { wrapper });
    await waitFor(() => expect(result.current.data).toBeDefined());
    const before = gets(sent);

    answer = job({ status: 'review', progress: 100, draftCount: 14, needsAttention: 2 });
    await fake.send('import:done', {
      jobId: JOB_ID,
      examId: EXAM.id,
      status: 'review',
      draftCount: 14,
      needsAttention: 2,
    });

    await waitFor(() =>
      expect(result.current.data).toMatchObject({
        status: 'review',
        progress: 100,
        draftCount: 14,
        needsAttention: 2,
      }),
    );
    await waitFor(() => expect(gets(sent)).toBe(before + 1));
  });

  it('marks the job failed with the code from import:done', async () => {
    let answer = job();
    stubApi({ [`GET ${JOB_PATH}`]: () => jsonResponse(200, answer) });
    const { result } = renderHook(useBoth, { wrapper });
    await waitFor(() => expect(result.current.data).toBeDefined());

    answer = job({ status: 'failed', errorCode: 'IMPORT_FILE_INVALID', canRetry: true });
    await fake.send('import:done', {
      jobId: JOB_ID,
      examId: EXAM.id,
      status: 'failed',
      error: 'IMPORT_FILE_INVALID',
    });

    await waitFor(() =>
      expect(result.current.data).toMatchObject({
        status: 'failed',
        errorCode: 'IMPORT_FILE_INVALID',
      }),
    );
    await waitFor(() => expect(result.current.data?.canRetry).toBe(true));
  });

  it('fetches the job again on every connect, which may have missed an event', async () => {
    const { sent } = stubApi({ [`GET ${JOB_PATH}`]: () => jsonResponse(200, job()) });
    const { result } = renderHook(useBoth, { wrapper });
    await waitFor(() => expect(result.current.data).toBeDefined());
    expect(gets(sent)).toBe(1);

    await fake.connect();
    await waitFor(() => expect(gets(sent)).toBe(2));
    await fake.disconnect();
    await fake.connect();
    await waitFor(() => expect(gets(sent)).toBe(3));
  });
});
