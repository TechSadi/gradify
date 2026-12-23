import { randomUUID } from 'node:crypto';
import { expect, type Page, type Request } from '@playwright/test';
import { createTeacher, signIn, WEB_URL } from './accounts';
import { choose } from './exams';
import { expectNoSidewaysScroll, isPhoneProject } from './helpers';
import { test } from './test';

// Step 4.1: Import PDF or Word, the Upload step. The e2e stack has no Backblaze B2, so the
// browser's PUT goes to a fake bucket host that page.route answers; the API's upload URL and the
// check after the upload are answered the same way. Creating the exam is real. Both projects.

const BUCKET = 'https://fake-bucket.s3.us-west-004.backblazeb2.com';
const PDF = 'application/pdf';
const INVALID = 'Upload a PDF or Word (.docx) file up to 20 MB.';

/** A tiny file that starts like a PDF. The API reads the bytes; here it is mocked. */
const pdfFile = (name = 'Midterm paper.pdf') => ({
  name,
  mimeType: PDF,
  buffer: Buffer.from('%PDF-1.4\n1 0 obj << >> endobj\ntrailer << >>\n%%EOF\n'),
});

const dropZone = (page: Page) => page.locator('section[aria-labelledby="upload-title"] > div');

interface UploadUrlBody {
  examId: string;
  fileName: string;
  contentType: string;
  size: number;
}

/**
 * Answers POST /api/imports/upload-url, the PUT to the bucket and POST /api/imports, and records
 * what the browser sent.
 */
async function fakeStorage(page: Page) {
  const userId = randomUUID();
  const jobId = randomUUID();
  const seen = {
    uploadUrl: [] as UploadUrlBody[],
    puts: [] as { request: Request; headers: Record<string, string> }[],
    created: [] as { examId: string; key: string; name: string }[],
    jobId,
  };

  await page.route('**/api/imports/upload-url', async (route) => {
    const body = route.request().postDataJSON() as UploadUrlBody;
    seen.uploadUrl.push(body);
    const key = `imports/${userId}/${jobId}/original.pdf`;
    await route.fulfill({
      status: 200,
      json: {
        key,
        url: `${BUCKET}/${key}?X-Amz-Signature=fake`,
        headers: { 'Content-Type': body.contentType, 'Content-Length': String(body.size) },
        expiresAt: new Date(Date.now() + 5 * 60_000).toISOString(),
      },
    });
  });

  // The bucket's CORS rule (pnpm storage:cors) allows PUT with Content-Type from the web app.
  const cors = {
    'Access-Control-Allow-Origin': WEB_URL,
    'Access-Control-Allow-Methods': 'PUT',
    'Access-Control-Allow-Headers': 'content-type',
  };
  await page.route(`${BUCKET}/**`, async (route) => {
    const request = route.request();
    if (request.method() === 'OPTIONS') {
      await route.fulfill({ status: 204, headers: cors });
      return;
    }
    seen.puts.push({ request, headers: await request.allHeaders() });
    await route.fulfill({ status: 200, headers: cors, body: '' });
  });

  await page.route('**/api/imports', async (route) => {
    const body = route.request().postDataJSON() as { examId: string; key: string; name: string };
    seen.created.push(body);
    await route.fulfill({
      status: 201,
      json: {
        id: jobId,
        examId: body.examId,
        fileName: body.name,
        fileSize: 1234,
        status: 'queued',
        stage: null,
        progress: 0,
        errorCode: null,
        pageCount: null,
        scanned: false,
        draftCount: 0,
        needsAttention: 0,
        canRetry: false,
        createdAt: new Date().toISOString(),
        kind: 'pdf',
        pageSizes: null,
        skippedPages: [],
        approvedCount: 0,
        canReview: false,
      },
    });
  });

  return seen;
}

/** A new exam through /exams/new with Import picked; ends on its Upload step. */
async function startImport(page: Page, title = 'Biology midterm') {
  await page.goto('/exams/new');
  await choose(page, 'Import PDF or Word');
  await expect(page.getByRole('radio', { name: 'Import PDF or Word' })).toBeChecked();
  await page.getByLabel('Exam title').fill(title);
  await page.getByLabel('Time limit').fill('30');
  await page.getByRole('button', { name: 'Continue to upload' }).click();
  await expect(page).toHaveURL(/\/exams\/[0-9a-f-]{36}\/import$/);
  await expect(page.getByRole('heading', { level: 1, name: 'Import questions' })).toBeVisible();
  await expect(page.getByText(`Exams / ${title}`)).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Drop your exam paper here' })).toBeVisible();
  return page.url().split('/').at(-2) as string;
}

/** The PUT went to the bucket with the signed type, and with nothing that identifies the teacher. */
function expectCleanPut(seen: Awaited<ReturnType<typeof fakeStorage>>, size: number) {
  expect(seen.puts).toHaveLength(1);
  const [{ request, headers }] = seen.puts as [(typeof seen.puts)[number]];
  expect(request.method()).toBe('PUT');
  expect(request.url().startsWith(`${BUCKET}/imports/`)).toBe(true);
  expect(headers['content-type']).toBe(PDF);
  expect(headers['cookie']).toBeUndefined();
  expect(headers['authorization']).toBeUndefined();
  // WebKit's interception doesn't expose a File body; Chromium's does.
  const body = request.postDataBuffer();
  if (body) expect(body.length).toBe(size);
}

test('Import on /exams/new creates the exam and opens its Upload step', async ({
  page,
  request,
}) => {
  await signIn(page, await createTeacher(request, 'Ousman Jallow'));
  await page.goto('/exams/new');
  const importOption = page.getByRole('radio', { name: 'Import PDF or Word' });
  await expect(importOption).toBeEnabled();
  await expect(page.getByRole('button', { name: 'Create exam' })).toBeVisible();
  await choose(page, 'Import PDF or Word');
  await expect(page.getByRole('button', { name: 'Continue to upload' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Create exam' })).toHaveCount(0);

  await startImport(page, 'Chemistry final');
  await expect(page.getByRole('list', { name: 'Import steps' })).toContainText(
    '1Upload2Processing3Review questions',
  );
});

test('a PDF chosen with Choose file goes straight to the bucket, then the job opens', async ({
  page,
  request,
}) => {
  await signIn(page, await createTeacher(request, 'Fatou Ceesay'));
  const examId = await startImport(page);
  const seen = await fakeStorage(page);
  const file = pdfFile();

  const chooser = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: 'Choose file' }).click();
  await (await chooser).setFiles(file);

  await expect(page).toHaveURL(`/exams/${examId}/import/${seen.jobId}`);
  expect(seen.uploadUrl).toEqual([
    { examId, fileName: file.name, contentType: PDF, size: file.buffer.length },
  ]);
  expectCleanPut(seen, file.buffer.length);
  expect(seen.created).toEqual([
    { examId, key: expect.stringMatching(/^imports\/.+\/original\.pdf$/), name: file.name },
  ]);
});

test('a PDF dropped on the drop zone uploads', async ({ page, request }) => {
  await signIn(page, await createTeacher(request, 'Lamin Touray'));
  const examId = await startImport(page);
  const seen = await fakeStorage(page);
  const file = pdfFile('Dropped paper.pdf');

  const dataTransfer = await page.evaluateHandle(
    ({ name, type, text }) => {
      const transfer = new DataTransfer();
      transfer.items.add(new File([text], name, { type }));
      return transfer;
    },
    { name: file.name, type: PDF, text: file.buffer.toString('latin1') },
  );
  const zone = dropZone(page);
  await zone.dispatchEvent('dragenter', { dataTransfer });
  await zone.dispatchEvent('dragover', { dataTransfer });
  await expect(page.getByRole('heading', { name: 'Drop to upload' })).toBeVisible();
  await zone.dispatchEvent('drop', { dataTransfer });

  await expect(page).toHaveURL(`/exams/${examId}/import/${seen.jobId}`);
  expect(seen.uploadUrl).toEqual([
    { examId, fileName: file.name, contentType: PDF, size: file.buffer.length },
  ]);
  expectCleanPut(seen, file.buffer.length);
  expect(seen.created).toHaveLength(1);
});

test('a file that is not a PDF or Word file is refused before anything uploads', async ({
  page,
  request,
}) => {
  await signIn(page, await createTeacher(request, 'Isatou Bah'));
  const examId = await startImport(page);
  const seen = await fakeStorage(page);

  const chooser = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: 'Choose file' }).click();
  await (
    await chooser
  ).setFiles({ name: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.from('hello') });

  await expect(page.getByText(INVALID)).toBeVisible();
  // Nothing to retry with the same file; another can be chosen.
  await expect(page.getByRole('button', { name: 'Try again' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Choose file' })).toBeVisible();
  await expect(page).toHaveURL(`/exams/${examId}/import`);
  expect(seen.uploadUrl).toHaveLength(0);
  expect(seen.puts).toHaveLength(0);
  expect(seen.created).toHaveLength(0);
});

test('at 390 px, /exams/new with Import and the Upload step never scroll sideways', async ({
  page,
  request,
}, testInfo) => {
  test.skip(!isPhoneProject(testInfo), 'Phone width only');
  await signIn(page, await createTeacher(request, 'Momodou Sowe'));

  await page.goto('/exams/new');
  await choose(page, 'Import PDF or Word');
  await expect(page.getByRole('button', { name: 'Continue to upload' })).toBeVisible();
  await expectNoSidewaysScroll(page);

  await startImport(page, `Geography ${'Hochgebirgslandschaften'.repeat(3)}`);
  await expectNoSidewaysScroll(page);

  // The error state, with its alert, fits too.
  const chooser = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: 'Choose file' }).click();
  await (
    await chooser
  ).setFiles({ name: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.from('hello') });
  await expect(page.getByText(INVALID)).toBeVisible();
  await expectNoSidewaysScroll(page);
});
