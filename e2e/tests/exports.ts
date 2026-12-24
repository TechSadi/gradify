import { expect, type Download, type Page, type TestInfo } from '@playwright/test';
import ExcelJS from 'exceljs';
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
