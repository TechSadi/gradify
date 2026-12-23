// @vitest-environment jsdom
import { ERROR_MESSAGES, type ImportJobView } from '@gradify/shared';
import { act, fireEvent, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { expectAccessible } from '@/test/axe';
import { errorResponse, EXAM, jsonResponse } from '@/test/fixtures';
import { renderWithQuery, stubApi } from '@/test/render';
import { UploadStep } from './UploadStep';

const push = vi.hoisted(() => vi.fn());
vi.mock('next/navigation', () => ({ useRouter: () => ({ push }) }));

/** Stands in for the browser's XMLHttpRequest: the test decides what happens to each upload. */
class FakeXhr {
  static all: FakeXhr[] = [];
  static get last(): FakeXhr | undefined {
    return FakeXhr.all.at(-1);
  }

  method = '';
  url = '';
  headers: Record<string, string> = {};
  body: unknown;
  withCredentials = false;
  status = 0;
  aborted = false;
  upload: { onprogress: ((event: ProgressEvent) => void) | null } = { onprogress: null };
  onload: (() => void) | null = null;
  onerror: (() => void) | null = null;
  onabort: (() => void) | null = null;

  open(method: string, url: string) {
    this.method = method;
    this.url = url;
  }
  setRequestHeader(name: string, value: string) {
    this.headers[name] = value;
  }
  send(body: unknown) {
    this.body = body;
    FakeXhr.all.push(this);
  }
  abort() {
    this.aborted = true;
    this.onabort?.();
  }

  progress(loaded: number, total: number) {
    act(() => this.upload.onprogress?.({ lengthComputable: true, loaded, total } as ProgressEvent));
  }
  respond(status: number) {
    this.status = status;
    act(() => this.onload?.());
  }
  fail() {
    act(() => this.onerror?.());
  }
}

beforeEach(() => {
  FakeXhr.all = [];
  vi.stubGlobal('XMLHttpRequest', FakeXhr);
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

const EXAM_ID = EXAM.id;
const KEY =
  'imports/0193b3c4-5d6e-7f80-8a9b-0c1d2e3f4a5b/0193b3c4-5d6e-7f80-8a9b-0000000000c1/original.pdf';
const PUT_URL = 'https://s3.eu-central-003.backblazeb2.com/uploads/key?X-Amz-Signature=abc';
const JOB: ImportJobView = {
  id: '0193b3c4-5d6e-7f80-8a9b-0000000000d1',
  examId: EXAM_ID,
  fileName: 'paper.pdf',
  fileSize: 9,
  status: 'queued',
  stage: null,
  progress: 0,
  errorCode: null,
  createdAt: '2026-12-22T10:00:00.000Z',
  pageCount: null,
  scanned: false,
  draftCount: 0,
  needsAttention: 0,
  canRetry: false,
  kind: 'pdf',
  pageSizes: null,
  skippedPages: [],
  approvedCount: 0,
  canReview: false,
};

const pdf = (name = 'paper.pdf') => new File(['%PDF-1.7\n'], name, { type: 'application/pdf' });
const signed = () =>
  jsonResponse(200, {
    key: KEY,
    url: PUT_URL,
    headers: { 'Content-Type': 'application/pdf', 'Content-Length': '9' },
    expiresAt: '2026-12-22T10:05:00.000Z',
  });
const created = () => jsonResponse(201, JOB);
const UPLOAD_URL = 'POST /api/imports/upload-url';
const CREATE = 'POST /api/imports';

const fileInput = (container: HTMLElement) =>
  container.querySelector<HTMLInputElement>('input[type="file"]')!;
const title = () => screen.getByText('Drop your exam paper here');
const MB = 1024 * 1024;

describe('UploadStep', () => {
  it('shows the mockup copy', async () => {
    const { container } = renderWithQuery(<UploadStep examId={EXAM_ID} />);

    expect(title()).toBeDefined();
    expect(
      screen.getByText(
        "PDF or Word (.docx), up to 20 MB. Scanned papers are fine, we'll read them with OCR.",
      ),
    ).toBeDefined();
    expect(screen.getByRole('button', { name: 'Choose file' })).toBeDefined();
    for (const item of [
      'Multiple choice, true/false and fill-in-the-blank are detected',
      'Answer keys are picked up when the paper includes them',
      'Nothing is published until you review each question',
    ]) {
      expect(screen.getByText(item)).toBeDefined();
    }
    const input = fileInput(container);
    expect(input.accept).toBe(
      '.pdf,.docx,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    );
    await expectAccessible(container);
  });

  it('opens the file picker from the keyboard', async () => {
    const ue = userEvent.setup();
    const click = vi.spyOn(HTMLInputElement.prototype, 'click').mockImplementation(() => {});
    renderWithQuery(<UploadStep examId={EXAM_ID} />);

    await ue.tab();
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Choose file' }));
    await ue.keyboard('{Enter}');

    expect(click).toHaveBeenCalledTimes(1);
    click.mockRestore();
  });

  it('uploads straight to storage with progress, then records the import', async () => {
    const ue = userEvent.setup();
    const { bodyOf } = stubApi({ [UPLOAD_URL]: signed, [CREATE]: created });
    const { container } = renderWithQuery(<UploadStep examId={EXAM_ID} />);
    const file = pdf();

    await ue.upload(fileInput(container), file);

    await waitFor(() => expect(FakeXhr.last).toBeDefined());
    expect(bodyOf(UPLOAD_URL)).toEqual({
      examId: EXAM_ID,
      fileName: 'paper.pdf',
      contentType: 'application/pdf',
      size: file.size,
    });
    const xhr = FakeXhr.last!;
    expect(xhr.method).toBe('PUT');
    expect(xhr.url).toBe(PUT_URL);
    // The browser sets Content-Length itself; storage never gets the teacher's token.
    expect(xhr.headers).toEqual({ 'Content-Type': 'application/pdf' });
    expect(xhr.withCredentials).toBe(false);
    expect(xhr.body).toBe(file);

    expect(screen.getByText('Uploading paper.pdf…')).toBeDefined();
    xhr.progress(45, 100);
    const bar = screen.getByRole('progressbar');
    expect(bar.getAttribute('aria-valuenow')).toBe('45');
    expect(screen.getByText('45%')).toBeDefined();
    await expectAccessible(container);

    xhr.respond(200);
    expect(await screen.findByText('Checking the file…')).toBeDefined();
    await waitFor(() => expect(push).toHaveBeenCalledWith(`/exams/${EXAM_ID}/import/${JOB.id}`));
    expect(bodyOf(CREATE)).toEqual({ examId: EXAM_ID, key: KEY, name: 'paper.pdf' });
  });

  it('uploads a dropped file', async () => {
    const { bodyOf } = stubApi({ [UPLOAD_URL]: signed, [CREATE]: created });
    renderWithQuery(<UploadStep examId={EXAM_ID} />);
    const file = new File(['PK\u0003\u0004'], 'paper.docx', {
      type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    });

    fireEvent.dragEnter(title(), { dataTransfer: { types: ['Files'], files: [] } });
    expect(screen.getByText('Drop to upload')).toBeDefined();
    fireEvent.drop(screen.getByText('Drop to upload'), {
      dataTransfer: { types: ['Files'], files: [file] },
    });

    await waitFor(() => expect(FakeXhr.last).toBeDefined());
    expect(bodyOf(UPLOAD_URL)).toMatchObject({
      fileName: 'paper.docx',
      contentType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    });
  });

  it.each([
    ['a text file', new File(['hello'], 'notes.txt', { type: 'text/plain' })],
    ['a PDF name on a text file', new File(['hello'], 'notes.pdf', { type: 'text/plain' })],
    ['an old Word file', new File(['x'], 'paper.doc', { type: 'application/msword' })],
    ['an empty file', new File([], 'paper.pdf', { type: 'application/pdf' })],
  ])('refuses %s before any request', async (_, file) => {
    const ue = userEvent.setup({ applyAccept: false });
    const { sent } = stubApi({});
    const { container } = renderWithQuery(<UploadStep examId={EXAM_ID} />);

    await ue.upload(fileInput(container), file);

    expect((await screen.findByRole('alert')).textContent).toContain(
      ERROR_MESSAGES.IMPORT_FILE_INVALID,
    );
    expect(sent).toEqual([]);
    expect(FakeXhr.all).toEqual([]);
    expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull();
  });

  it('refuses a file over 20 MB before any request', async () => {
    const ue = userEvent.setup();
    const { sent } = stubApi({});
    const { container } = renderWithQuery(<UploadStep examId={EXAM_ID} />);
    const big = pdf();
    Object.defineProperty(big, 'size', { value: 20 * MB + 1 });

    await ue.upload(fileInput(container), big);

    expect((await screen.findByRole('alert')).textContent).toContain(
      ERROR_MESSAGES.IMPORT_FILE_INVALID,
    );
    expect(sent).toEqual([]);
  });

  it('says when the upload fails, and tries again with the same file', async () => {
    const ue = userEvent.setup();
    const { sent } = stubApi({ [UPLOAD_URL]: signed, [CREATE]: created });
    const { container } = renderWithQuery(<UploadStep examId={EXAM_ID} />);

    await ue.upload(fileInput(container), pdf());
    await waitFor(() => expect(FakeXhr.last).toBeDefined());
    FakeXhr.last!.fail();

    expect((await screen.findByRole('alert')).textContent).toContain(
      'Upload failed. Check your connection and try again.',
    );
    await expectAccessible(container);
    await ue.click(screen.getByRole('button', { name: 'Try again' }));

    await waitFor(() => expect(FakeXhr.all).toHaveLength(2));
    expect(sent.filter(({ route }) => route === UPLOAD_URL)).toHaveLength(2);
    FakeXhr.last!.respond(200);
    await waitFor(() => expect(push).toHaveBeenCalled());
  });

  it('treats a refused PUT like a failed upload', async () => {
    const ue = userEvent.setup();
    stubApi({ [UPLOAD_URL]: signed });
    const { container } = renderWithQuery(<UploadStep examId={EXAM_ID} />);

    await ue.upload(fileInput(container), pdf());
    await waitFor(() => expect(FakeXhr.last).toBeDefined());
    FakeXhr.last!.respond(403);

    expect((await screen.findByRole('alert')).textContent).toContain(
      'Upload failed. Check your connection and try again.',
    );
    expect(screen.getByRole('button', { name: 'Try again' })).toBeDefined();
  });

  it('shows the API’s refusal when the uploaded file is not a real PDF or Word file', async () => {
    const ue = userEvent.setup();
    stubApi({
      [UPLOAD_URL]: signed,
      [CREATE]: () => errorResponse(400, 'IMPORT_FILE_INVALID', ERROR_MESSAGES.IMPORT_FILE_INVALID),
    });
    const { container } = renderWithQuery(<UploadStep examId={EXAM_ID} />);

    await ue.upload(fileInput(container), pdf());
    await waitFor(() => expect(FakeXhr.last).toBeDefined());
    FakeXhr.last!.respond(200);

    expect((await screen.findByRole('alert')).textContent).toContain(
      ERROR_MESSAGES.IMPORT_FILE_INVALID,
    );
    expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Choose file' })).toBeDefined();
    expect(push).not.toHaveBeenCalled();
  });

  it('says when a limit is reached', async () => {
    const ue = userEvent.setup();
    stubApi({
      [UPLOAD_URL]: () => errorResponse(403, 'LIMIT_REACHED', ERROR_MESSAGES.LIMIT_REACHED),
    });
    const { container } = renderWithQuery(<UploadStep examId={EXAM_ID} />);

    await ue.upload(fileInput(container), pdf());

    expect((await screen.findByRole('alert')).textContent).toContain(ERROR_MESSAGES.LIMIT_REACHED);
    expect(FakeXhr.all).toEqual([]);
    expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull();
  });

  it('says how long to wait when there were too many imports', async () => {
    const ue = userEvent.setup();
    stubApi({
      [UPLOAD_URL]: () =>
        new Response(
          JSON.stringify({
            error: {
              code: 'RATE_LIMITED',
              message: 'Too many requests. Wait a moment and try again.',
            },
          }),
          { status: 429, headers: { 'Content-Type': 'application/json', 'Retry-After': '2520' } },
        ),
    });
    const { container } = renderWithQuery(<UploadStep examId={EXAM_ID} />);

    await ue.upload(fileInput(container), pdf());

    expect((await screen.findByRole('alert')).textContent).toContain(
      'Too many requests. Wait a moment and try again. Try again in 42 minutes.',
    );
    expect(FakeXhr.all).toEqual([]);
    // Trying again at once would be refused too.
    expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Choose file' })).toBeDefined();
  });

  it('announces each state', async () => {
    const ue = userEvent.setup();
    stubApi({ [UPLOAD_URL]: signed, [CREATE]: created });
    const { container } = renderWithQuery(<UploadStep examId={EXAM_ID} />);

    await ue.upload(fileInput(container), pdf());
    await waitFor(() => expect(FakeXhr.last).toBeDefined());

    const live = screen.getByRole('status');
    expect(live.textContent).toContain('Uploading paper.pdf…');
    FakeXhr.last!.respond(200);
    await waitFor(() => expect(live.textContent).toContain('Checking the file…'));
  });

  it('stops the upload when the page goes away', async () => {
    const ue = userEvent.setup();
    stubApi({ [UPLOAD_URL]: signed });
    const { container, unmount } = renderWithQuery(<UploadStep examId={EXAM_ID} />);

    await ue.upload(fileInput(container), pdf());
    await waitFor(() => expect(FakeXhr.last).toBeDefined());
    unmount();

    expect(FakeXhr.last!.aborted).toBe(true);
  });
});
