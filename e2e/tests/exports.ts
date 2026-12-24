import { readFile } from 'node:fs/promises';
import { expect, type Download, type Page, type TestInfo } from '@playwright/test';
import ExcelJS from 'exceljs';
import { PDFParse } from 'pdf-parse';
import { button } from './exams';

/**
 * The results workbook's name: `<exam-title>-<YYYY-MM-DD>-results.xlsx` (docs/ARCHITECTURE.md,
 * Exports). The browser keeps the title as written (the UTF-8 `filename*`).
 */
export const XLSX_FILENAME = /-\d{4}-\d{2}-\d{2}-results\.xlsx$/;

/** Its sheets, in order. */
export const XLSX_SHEETS = ['Students', 'Questions', 'Summary'];

/**
 * Clicks Export Excel and waits for the file. Each click counts against the teacher's export
 * limit (10 a minute, docs/SECURITY.md), so a test clicks it once.
 */
export async function exportExcel(page: Page): Promise<Download> {
  const excel = button(page, 'Export Excel');
  await expect(excel).toBeEnabled();
  const [download] = await Promise.all([page.waitForEvent('download'), excel.click()]);
  expect(download.suggestedFilename()).toMatch(XLSX_FILENAME);
  return download;
}

/** Saves the download in the test's output folder and opens it as Excel would. */
export async function readWorkbook(download: Download, testInfo: TestInfo) {
  const path = testInfo.outputPath('results.xlsx');
  await download.saveAs(path);
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.readFile(path);
  return workbook;
}

/** The results report's name: `<exam-title>-<YYYY-MM-DD>-results.pdf` (docs/ARCHITECTURE.md). */
export const PDF_FILENAME = /-\d{4}-\d{2}-\d{2}-results\.pdf$/;

/**
 * Clicks Export PDF and waits for the file. It shares the export limit with Export Excel
 * (10 a minute, docs/SECURITY.md), so a test clicks it once.
 */
export async function exportPdf(page: Page): Promise<Download> {
  const pdf = button(page, 'Export PDF');
  await expect(pdf).toBeEnabled();
  const [download] = await Promise.all([page.waitForEvent('download'), pdf.click()]);
  expect(download.suggestedFilename()).toMatch(PDF_FILENAME);
  return download;
}

/** Saves the download in the test's output folder and reads its text back with pdf-parse. */
export async function readPdfText(download: Download, testInfo: TestInfo): Promise<string> {
  const path = testInfo.outputPath('results.pdf');
  await download.saveAs(path);
  const parser = new PDFParse({ data: new Uint8Array(await readFile(path)) });
  try {
    return (await parser.getText()).text;
  } finally {
    await parser.destroy();
  }
}
