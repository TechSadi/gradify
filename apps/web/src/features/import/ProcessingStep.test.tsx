// @vitest-environment jsdom
import { render, screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { expectAccessible } from '@/test/axe';
import { job } from './importFixtures';
import { formatFileMeta, ProcessingStep, processingRows } from './ProcessingStep';

const rowsOf = (overrides: Parameters<typeof job>[0]) =>
  processingRows(job(overrides)).map(({ label, state }) => `${label}: ${state}`);

describe('processingRows', () => {
  it('shows the OCR row for a scanned file, ticking the rows before the current stage', () => {
    expect(rowsOf({ stage: 'finding_questions', scanned: true })).toEqual([
      'File uploaded: done',
      'Reading scanned pages (OCR): done',
      'Finding questions and answer options: current',
      'Matching the answer key: pending',
    ]);
  });

  it('leaves the OCR row out for a file with a text layer', () => {
    expect(rowsOf({ stage: 'matching_key', scanned: false })).toEqual([
      'File uploaded: done',
      'Finding questions and answer options: done',
      'Matching the answer key: current',
    ]);
  });

  it('shows the OCR row while the worker is on it, even before the job knows it is scanned', () => {
    expect(rowsOf({ stage: 'ocr', scanned: false })).toEqual([
      'File uploaded: done',
      'Reading scanned pages (OCR): current',
      'Finding questions and answer options: pending',
      'Matching the answer key: pending',
    ]);
  });

  it('makes the first row after the upload current while the file is read', () => {
    expect(rowsOf({ stage: 'reading', scanned: false, pageCount: null })).toEqual([
      'File uploaded: done',
      'Finding questions and answer options: current',
      'Matching the answer key: pending',
    ]);
    expect(rowsOf({ stage: 'reading', scanned: true })).toEqual([
      'File uploaded: done',
      'Reading scanned pages (OCR): current',
      'Finding questions and answer options: pending',
      'Matching the answer key: pending',
    ]);
  });

  it('has only the upload done while the job waits in the queue', () => {
    expect(
      rowsOf({ status: 'queued', stage: null, progress: 0, scanned: false, pageCount: null }),
    ).toEqual([
      'File uploaded: done',
      'Finding questions and answer options: pending',
      'Matching the answer key: pending',
    ]);
  });
});

describe('formatFileMeta', () => {
  it('reads like the mockup once everything is known', () => {
    expect(formatFileMeta(job())).toBe('4 pages · 2.8 MB · scanned');
  });

  it('leaves out what is not known yet, and uses the singular', () => {
    expect(formatFileMeta(job({ pageCount: null, scanned: false }))).toBe('2.8 MB');
    expect(formatFileMeta(job({ pageCount: 1, scanned: false, fileSize: 340 * 1024 }))).toBe(
      '1 page · 340 KB',
    );
  });
});

describe('ProcessingStep', () => {
  it('shows the file, the percent, the bar, the rows and the footer', async () => {
    const { container } = render(<ProcessingStep job={job()} />);

    expect(screen.getByText('chem210_quiz1_scan.pdf')).toBeDefined();
    expect(screen.getByText('4 pages · 2.8 MB · scanned')).toBeDefined();
    expect(screen.getByText('68%')).toBeDefined();

    const bar = screen.getByRole('progressbar', { name: 'Import progress' });
    expect(bar.getAttribute('aria-valuenow')).toBe('68');
    expect(bar.getAttribute('aria-valuemin')).toBe('0');
    expect(bar.getAttribute('aria-valuemax')).toBe('100');

    const rows = within(screen.getByRole('list', { name: 'Import progress steps' })).getAllByRole(
      'listitem',
    );
    expect(rows.map((row) => row.getAttribute('data-state'))).toEqual([
      'done',
      'done',
      'current',
      'pending',
    ]);
    expect(rows[2]!.getAttribute('aria-current')).toBe('step');
    expect(
      screen.getByText('This usually takes under a minute. You can leave this page.'),
    ).toBeDefined();
    expect(screen.queryByRole('button', { name: /skip to review/i })).toBeNull();
    await expectAccessible(container);
  });

  it('announces the current stage politely', () => {
    const { rerender } = render(<ProcessingStep job={job({ stage: 'ocr' })} />);
    const status = screen.getByRole('status');
    expect(status.textContent).toBe('Reading scanned pages (OCR)');

    rerender(<ProcessingStep job={job({ stage: 'matching_key', progress: 90 })} />);
    expect(screen.getByRole('status').textContent).toBe('Matching the answer key');
    expect(screen.getByRole('progressbar').getAttribute('aria-valuenow')).toBe('90');
  });

  it('starts at 0% while queued', () => {
    render(<ProcessingStep job={job({ status: 'queued', stage: null, progress: 0 })} />);
    expect(screen.getByText('0%')).toBeDefined();
    expect(screen.getByRole('progressbar').getAttribute('aria-valuenow')).toBe('0');
  });
});
