import { createHash } from 'node:crypto';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { type ImportContentType, ZIP_MAX_ENTRIES, ZIP_MAX_UNCOMPRESSED } from '@gradify/shared';
import { buildZip, minimalDocx, minimalPdf } from '../../../test/support/zip';
import { inspectFile } from './inspect';

const PDF: ImportContentType = 'application/pdf';
const DOCX: ImportContentType =
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document';

describe('inspectFile', () => {
  let dir: string;
  let n = 0;
  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), 'inspect-spec-'));
  });
  afterAll(() => rm(dir, { recursive: true, force: true }));

  const file = async (content: Buffer) => {
    const path = join(dir, `file-${n++}`);
    await writeFile(path, content);
    return path;
  };

  it('passes a PDF and gives its SHA-256', async () => {
    const content = minimalPdf();

    const result = await inspectFile(await file(content), PDF);

    expect(result).toEqual({
      ok: true,
      mime: PDF,
      size: content.length,
      sha256: createHash('sha256').update(content).digest('hex'),
    });
  });

  it('passes a Word document', async () => {
    const result = await inspectFile(await file(minimalDocx()), DOCX);

    expect(result).toMatchObject({ ok: true, mime: DOCX });
  });

  it.each([
    ['a text file named .pdf', Buffer.from('hello, this is not a pdf'), PDF],
    ['an executable named .pdf', Buffer.from('MZ\x90\x00\x03\x00\x00\x00'), PDF],
    ['a PNG named .docx', Buffer.from('\x89PNG\r\n\x1a\n0000', 'latin1'), DOCX],
    ['an empty file', Buffer.alloc(0), PDF],
    ['a PDF sent as a Word document', minimalPdf(), DOCX],
    ['a Word document sent as a PDF', minimalDocx(), PDF],
    ['%PDF later in the file', Buffer.from(' %PDF-1.4\n'), PDF],
  ])('refuses wrong magic bytes: %s', async (_name, content, declared) => {
    const result = await inspectFile(await file(content), declared);

    expect(result.ok).toBe(false);
  });

  it('refuses a ZIP that is not a Word document', async () => {
    const zip = buildZip([{ name: 'xl/workbook.xml', data: '<workbook/>' }]);

    expect(await inspectFile(await file(zip), DOCX)).toMatchObject({ ok: false });
  });

  it.each(['word/vbaProject.bin', 'customUI/VBAPROJECT.BIN', 'vbaProject.bin'])(
    'refuses a document with macros (%s)',
    async (name) => {
      const docx = minimalDocx([{ name, data: 'macro' }]);

      expect(await inspectFile(await file(docx), DOCX)).toMatchObject({ ok: false });
    },
  );

  it(`refuses more than ${ZIP_MAX_ENTRIES} entries`, async () => {
    const extra = Array.from({ length: ZIP_MAX_ENTRIES - 2 }, (_, i) => ({
      name: `word/media/${i}.txt`,
    }));

    expect(await inspectFile(await file(minimalDocx(extra.slice(0, -1))), DOCX)).toMatchObject({
      ok: true,
    });
    expect(await inspectFile(await file(minimalDocx(extra)), DOCX)).toMatchObject({ ok: false });
  });

  it('refuses a zip bomb by its declared uncompressed sizes', async () => {
    const half = ZIP_MAX_UNCOMPRESSED / 2;
    const bomb = minimalDocx([
      { name: 'word/a.xml', declaredSize: half },
      { name: 'word/b.xml', declaredSize: half },
    ]);

    expect(await inspectFile(await file(bomb), DOCX)).toMatchObject({ ok: false });
  });

  it('refuses a broken ZIP', async () => {
    const broken = minimalDocx().subarray(0, 60);

    expect(await inspectFile(await file(broken), DOCX)).toMatchObject({ ok: false });
  });

  it('refuses entries that climb out of the archive', async () => {
    const docx = minimalDocx([{ name: '../evil.txt', data: 'x' }]);

    expect(await inspectFile(await file(docx), DOCX)).toMatchObject({ ok: false });
  });
});
