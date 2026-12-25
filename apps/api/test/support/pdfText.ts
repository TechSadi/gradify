import { dirname, join } from 'node:path';
import { PDFParse } from 'pdf-parse';

/**
 * pdf.js would import its worker with a dynamic import(), which Jest's CommonJS runtime refuses.
 * Loaded here instead (compiled by jest.config.js), the worker registers itself on globalThis
 * and pdf.js runs it in-process.
 */
function loadWorker(): void {
  if ((globalThis as { pdfjsWorker?: unknown }).pdfjsWorker !== undefined) return;
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  require(join(dirname(require.resolve('pdf-parse')), 'pdf.worker.mjs'));
}

/** The text of a PDF, read back with pdf-parse (pdf.js), and its number of pages. */
export async function pdfText(pdf: Buffer): Promise<{ text: string; pages: number }> {
  loadWorker();
  const parser = new PDFParse({ data: new Uint8Array(pdf) });
  try {
    const result = await parser.getText();
    return { text: result.text, pages: result.total };
  } finally {
    await parser.destroy();
  }
}
