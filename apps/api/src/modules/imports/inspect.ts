import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { open } from 'node:fs/promises';
import {
  IMPORT_MAX_BYTES,
  type ImportContentType,
  ZIP_MAX_ENTRIES,
  ZIP_MAX_UNCOMPRESSED,
} from '@gradify/shared';
import yauzl from 'yauzl';

// Checks an uploaded file before it becomes a job (docs/SECURITY.md › File uploads and the
// import worker). Nothing here opens or runs the file's content: a PDF is only recognised by its
// first bytes, and a ZIP only by its central directory.

const PDF = 'application/pdf';
const DOCX = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
const PDF_MAGIC = Buffer.from('%PDF-', 'latin1');
const ZIP_MAGIC = Buffer.from([0x50, 0x4b, 0x03, 0x04]);

export type InspectResult =
  | { ok: true; mime: ImportContentType; size: number; sha256: string }
  /** `reason` is for logs only; the teacher sees IMPORT_FILE_INVALID. */
  | { ok: false; reason: string };

/** Whether the file at `path` really is the declared type, and its SHA-256. */
export async function inspectFile(
  path: string,
  declared: ImportContentType,
): Promise<InspectResult> {
  const { head, size } = await readHead(path, PDF_MAGIC.length);
  if (size === 0) return refuse('empty file');
  if (size > IMPORT_MAX_BYTES) return refuse('too large');

  let mime: ImportContentType;
  if (head.subarray(0, PDF_MAGIC.length).equals(PDF_MAGIC)) {
    mime = PDF;
  } else if (head.subarray(0, ZIP_MAGIC.length).equals(ZIP_MAGIC)) {
    const problem = await checkDocx(path);
    if (problem) return refuse(problem);
    mime = DOCX;
  } else {
    return refuse('unknown magic bytes');
  }
  if (mime !== declared) return refuse(`content is ${mime}, declared ${declared}`);

  return { ok: true, mime, size, sha256: await sha256(path) };
}

const refuse = (reason: string): InspectResult => ({ ok: false, reason });

async function readHead(path: string, length: number): Promise<{ head: Buffer; size: number }> {
  const handle = await open(path, 'r');
  try {
    const { size } = await handle.stat();
    const head = Buffer.alloc(length);
    const { bytesRead } = await handle.read(head, 0, length, 0);
    return { head: head.subarray(0, bytesRead), size };
  } finally {
    await handle.close();
  }
}

/**
 * A Word document: a ZIP with word/document.xml, no macros (vbaProject.bin anywhere), at most
 * ZIP_MAX_ENTRIES entries and ZIP_MAX_UNCOMPRESSED bytes once unpacked (zip-bomb guard), as the
 * central directory declares them. Returns the problem, or null.
 */
function checkDocx(path: string): Promise<string | null> {
  return new Promise((resolve) => {
    // decodeStrings refuses absolute paths, `..` and backslashes in entry names.
    yauzl.open(path, { lazyEntries: true, autoClose: true, decodeStrings: true }, (error, zip) => {
      if (error || !zip) return resolve(`not a valid ZIP (${error?.message ?? 'no archive'})`);

      let settled = false;
      const finish = (problem: string | null) => {
        if (settled) return;
        settled = true;
        zip.close();
        resolve(problem);
      };

      if (zip.entryCount > ZIP_MAX_ENTRIES) return finish(`${zip.entryCount} entries`);
      let entries = 0;
      let unpacked = 0;
      let hasDocument = false;

      zip.on('entry', (entry: yauzl.Entry) => {
        entries++;
        unpacked += entry.uncompressedSize;
        const name = entry.fileName;
        if (entries > ZIP_MAX_ENTRIES) return finish('too many entries');
        if (unpacked > ZIP_MAX_UNCOMPRESSED) return finish('too large once unpacked');
        if (name.toLowerCase().split('/').pop() === 'vbaproject.bin') {
          return finish('contains macros');
        }
        if (name === 'word/document.xml') hasDocument = true;
        zip.readEntry();
      });
      zip.on('end', () => finish(hasDocument ? null : 'no word/document.xml'));
      zip.on('error', (zipError: Error) => finish(`not a valid ZIP (${zipError.message})`));
      zip.readEntry();
    });
  });
}

/** The file's SHA-256, hex. */
export async function sha256(path: string): Promise<string> {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(path)) hash.update(chunk as Buffer);
  return hash.digest('hex');
}
