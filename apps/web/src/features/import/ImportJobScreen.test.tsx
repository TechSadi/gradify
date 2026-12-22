// @vitest-environment jsdom
import {
  DEFAULT_DELIVERY,
  ERROR_MESSAGES,
  type ExamDetailDTO,
  type ImportJobView,
} from '@gradify/shared';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeTeacherSocket } from '@/features/sessions/socketFake';
import { expectAccessible } from '@/test/axe';
import { errorResponse, EXAM, jsonResponse } from '@/test/fixtures';
import { renderWithQuery, stubApi } from '@/test/render';
import { ImportJobScreen } from './ImportJobScreen';
import { job, JOB_ID, JOB_PATH } from './importFixtures';

const mocks = vi.hoisted(() => ({ createSocket: vi.fn() }));
vi.mock('@/lib/socket', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/socket')>()),
  createSocket: mocks.createSocket,
}));

let fake: ReturnType<typeof fakeTeacherSocket>;
beforeEach(() => {
  fake = fakeTeacherSocket();
  mocks.createSocket.mockReturnValue(fake.app);
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

const DETAIL: ExamDetailDTO = {
  ...EXAM,
  title: 'Organic Chemistry, Quiz 1',
  instructions: null,
  delivery: DEFAULT_DELIVERY,
  questions: [],
};

const RETRY_PATH = `POST ${JOB_PATH}/retry`;

function stub(first: ImportJobView, extra: Parameters<typeof stubApi>[0] = {}) {
  let current = first;
  const api = stubApi({
    [`GET /api/exams/${EXAM.id}`]: () => jsonResponse(200, DETAIL),
    [`GET ${JOB_PATH}`]: () => jsonResponse(200, current),
    ...extra,
  });
  return { ...api, set: (next: ImportJobView) => (current = next) };
}

const renderScreen = () => renderWithQuery(<ImportJobScreen examId={EXAM.id} jobId={JOB_ID} />);

const currentStep = () =>
  within(screen.getByRole('list', { name: 'Import steps' }))
    .getAllByRole('listitem')
    .find((step) => step.getAttribute('aria-current') === 'step')?.textContent;

describe('ImportJobScreen', () => {
  it('shows the Processing step with the job’s progress', async () => {
    stub(job());
    const { container } = renderScreen();

    expect(screen.getByRole('heading', { level: 1, name: 'Import questions' })).toBeDefined();
    expect(await screen.findByText('chem210_quiz1_scan.pdf')).toBeDefined();
    expect(await screen.findByText('Exams / Organic Chemistry, Quiz 1')).toBeDefined();
    expect(currentStep()).toBe('2Processing');
    expect(screen.getByRole('progressbar').getAttribute('aria-valuenow')).toBe('68');
    await expectAccessible(container);
  });

  it('moves the bar on import:progress', async () => {
    stub(job());
    renderScreen();
    await screen.findByRole('progressbar');

    await fake.send('import:progress', {
      jobId: JOB_ID,
      examId: EXAM.id,
      stage: 'matching_key',
      progress: 92,
    });

    expect(await screen.findByText('92%')).toBeDefined();
    expect(screen.getByRole('progressbar').getAttribute('aria-valuenow')).toBe('92');
  });

  it('ends in Review questions with the banner on import:done', async () => {
    const api = stub(job());
    const { container } = renderScreen();
    await screen.findByRole('progressbar');

    api.set(job({ status: 'review', progress: 100, draftCount: 14, needsAttention: 2 }));
    await fake.send('import:done', {
      jobId: JOB_ID,
      examId: EXAM.id,
      status: 'review',
      draftCount: 14,
      needsAttention: 2,
    });

    expect(
      await screen.findByText(
        'We found 14 questions. 2 need your attention before you can add them.',
      ),
    ).toBeDefined();
    expect(currentStep()).toBe('3Review questions');
    expect(screen.queryByRole('progressbar')).toBeNull();
    await expectAccessible(container);
  });

  it.each([
    [1, 1, 'We found 1 question. 1 needs your attention before you can add it.'],
    [5, 0, 'We found 5 questions.'],
  ])('words the banner for %i found and %i to check', async (found, attention, text) => {
    stub(job({ status: 'review', progress: 100, draftCount: found, needsAttention: attention }));
    renderScreen();
    expect(await screen.findByText(text)).toBeDefined();
  });

  it('shows the failure with Retry, which queues the job again', async () => {
    const api = stub(
      job({ status: 'failed', stage: null, errorCode: 'IMPORT_FAILED', canRetry: true }),
      {
        [RETRY_PATH]: () =>
          jsonResponse(200, job({ status: 'queued', stage: null, progress: 0, canRetry: false })),
      },
    );
    const { container } = renderScreen();

    expect(
      await screen.findByText('We couldn’t read this file. Try exporting it again as PDF.'),
    ).toBeDefined();
    expect(currentStep()).toBe('2Processing');
    const another = screen.getByRole('link', { name: 'Upload another file' });
    expect(another.getAttribute('href')).toBe(`/exams/${EXAM.id}/import`);
    await expectAccessible(container);

    await userEvent.click(screen.getByRole('button', { name: 'Retry' }));

    await waitFor(() => expect(api.sent.some((call) => call.route === RETRY_PATH)).toBe(true));
    expect(await screen.findByRole('progressbar')).toBeDefined();
    expect(screen.getByText('0%')).toBeDefined();
  });

  it('shows the failure from import:done, with Retry once the job says it can', async () => {
    const api = stub(job());
    renderScreen();
    await screen.findByRole('progressbar');

    api.set(job({ status: 'failed', errorCode: 'IMPORT_FAILED', canRetry: true }));
    await fake.send('import:done', {
      jobId: JOB_ID,
      examId: EXAM.id,
      status: 'failed',
      error: 'IMPORT_FAILED',
    });

    expect(
      await screen.findByText('We couldn’t read this file. Try exporting it again as PDF.'),
    ).toBeDefined();
    expect(await screen.findByRole('button', { name: 'Retry' })).toBeDefined();
  });

  it('leaves only Upload another file after the one retry', async () => {
    stub(job({ status: 'failed', errorCode: 'IMPORT_FILE_INVALID', canRetry: false }));
    renderScreen();

    expect(await screen.findByText('Upload a PDF or Word (.docx) file up to 20 MB.')).toBeDefined();
    expect(screen.queryByRole('button', { name: 'Retry' })).toBeNull();
    expect(screen.getByRole('link', { name: 'Upload another file' })).toBeDefined();
  });

  it('says why when the retry is refused', async () => {
    stub(job({ status: 'failed', errorCode: 'IMPORT_FAILED', canRetry: true }), {
      [RETRY_PATH]: () =>
        errorResponse(409, 'IMPORT_NOT_RETRYABLE', ERROR_MESSAGES.IMPORT_NOT_RETRYABLE),
    });
    renderScreen();

    await userEvent.click(await screen.findByRole('button', { name: 'Retry' }));

    expect(await screen.findByText(ERROR_MESSAGES.IMPORT_NOT_RETRYABLE)).toBeDefined();
  });

  it('offers Try again when the job can’t be loaded', async () => {
    stubApi({
      [`GET /api/exams/${EXAM.id}`]: () => jsonResponse(200, DETAIL),
      [`GET ${JOB_PATH}`]: () => errorResponse(404, 'NOT_FOUND'),
    });
    renderScreen();

    expect(await screen.findByText('Couldn’t load this import')).toBeDefined();
    expect(screen.getByRole('button', { name: 'Try again' })).toBeDefined();
  });
});
