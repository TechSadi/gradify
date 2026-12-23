// @vitest-environment jsdom
import type { ImportDraftView, ImportJobView } from '@gradify/shared';
import { fireEvent, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { expectAccessible } from '@/test/axe';
import { errorResponse, jsonResponse } from '@/test/fixtures';
import { renderWithQuery, stubApi } from '@/test/render';
import {
  BLANK_DRAFT,
  DRAFTS,
  FLAGGED_DRAFT,
  JOB_PATH,
  MCQ_DRAFT,
  reviewJob,
} from './importFixtures';
import { boxStyle, PageViewer } from './PageViewer';

afterEach(() => vi.unstubAllGlobals());

const url = (page: number, version = 1) =>
  `https://f003.backblazeb2.com/file/uploads/page-${page}.png?v=${version}`;
const pageAnswer =
  (page: number, version = 1) =>
  () =>
    jsonResponse(200, { url: url(page, version), expiresAt: '2026-12-22T10:10:00.000Z' });

function renderViewer(
  job: ImportJobView = reviewJob(),
  props: { page?: number; selectedId?: string | null; drafts?: typeof DRAFTS } = {},
) {
  const onPageChange = vi.fn();
  const onSelectDraft = vi.fn();
  const view = renderWithQuery(
    <PageViewer
      job={job}
      page={props.page ?? 1}
      onPageChange={onPageChange}
      drafts={props.drafts ?? DRAFTS}
      selectedId={props.selectedId === undefined ? MCQ_DRAFT.id : props.selectedId}
      onSelectDraft={onSelectDraft}
    />,
  );
  return { ...view, onPageChange, onSelectDraft };
}

describe('boxStyle', () => {
  it('places a bbox as percentages of its page', () => {
    expect(boxStyle([59.5, 84.2, 535.5, 252.6], [595, 842])).toEqual({
      left: '10%',
      top: '10%',
      width: '80%',
      height: '20%',
    });
  });

  it('keeps a box that overhangs the page on it', () => {
    expect(boxStyle([-2, -1.5, 597, 843], [595, 842])).toEqual({
      left: '0%',
      top: '0%',
      width: '100%',
      height: '100%',
    });
  });
});

describe('PageViewer', () => {
  it('shows the page with a box per question, the selected one marked', async () => {
    stubApi({ [`GET ${JOB_PATH}/pages/1`]: pageAnswer(1) });
    const { container, onSelectDraft } = renderViewer();

    expect(screen.getByRole('heading', { name: 'Original · page 1 of 2' })).toBeDefined();
    const image = await screen.findByRole<HTMLImageElement>('img', {
      name: 'Page 1 of the original file',
    });
    expect(image.src).toBe(url(1));
    const first = screen.getByRole('button', { name: 'Question 1' });
    expect(first.style.left).toBe('10%');
    expect(first.style.top).toBe('10%');
    expect(first.style.width).toBe('80%');
    expect(first.style.height).toBe('20%');
    expect(first.getAttribute('aria-pressed')).toBe('true');
    // The flagged question on the same page; page 2's question is not shown.
    const second = screen.getByRole('button', { name: 'Question 2' });
    expect(second.getAttribute('aria-pressed')).toBe('false');
    expect(second.className).toContain('border-amber');
    expect(screen.queryByRole('button', { name: 'Question 3' })).toBeNull();

    await userEvent.click(second);
    expect(onSelectDraft).toHaveBeenCalledWith(FLAGGED_DRAFT.id);
    await expectAccessible(container);
  });

  it('marks a box that still lacks its answer', async () => {
    stubApi({ [`GET ${JOB_PATH}/pages/1`]: pageAnswer(1) });
    const missing = { ...FLAGGED_DRAFT, flags: ['no_answer' as const], correct: null };
    renderViewer(reviewJob(), { drafts: [MCQ_DRAFT, missing] });
    expect((await screen.findByRole('button', { name: 'Question 2' })).className).toContain(
      'border-amber',
    );
  });

  it('leaves a box clear once its missing answer was chosen', async () => {
    stubApi({ [`GET ${JOB_PATH}/pages/1`]: pageAnswer(1) });
    // FLAGGED_DRAFT is a true/false question.
    const answered = {
      ...FLAGGED_DRAFT,
      flags: ['no_answer' as const],
      correct: { value: true },
    } as ImportDraftView;
    renderViewer(reviewJob(), { drafts: [MCQ_DRAFT, answered] });
    expect((await screen.findByRole('button', { name: 'Question 2' })).className).not.toContain(
      'border-amber',
    );
  });

  it('moves between pages, within the file', async () => {
    stubApi({ [`GET ${JOB_PATH}/pages/2`]: pageAnswer(2) });
    const { onPageChange } = renderViewer(reviewJob(), { page: 2, selectedId: BLANK_DRAFT.id });
    expect(screen.getByRole('heading', { name: 'Original · page 2 of 2' })).toBeDefined();
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Next page' }).disabled).toBe(
      true,
    );
    await userEvent.click(screen.getByRole('button', { name: 'Previous page' }));
    expect(onPageChange).toHaveBeenCalledWith(1);
  });

  it('says a skipped page was not read, without asking for it', () => {
    const api = stubApi({});
    renderViewer(reviewJob({ skippedPages: [1] }));
    expect(screen.getByText('Not read: monthly scan limit reached')).toBeDefined();
    expect(api.sent).toEqual([]);
  });

  it('shows the selected question’s text for a Word file', async () => {
    const api = stubApi({});
    const { container } = renderViewer(
      reviewJob({ kind: 'docx', pageCount: null, pageSizes: null }),
      { selectedId: FLAGGED_DRAFT.id },
    );
    expect(screen.getByRole('heading', { name: 'Original text' })).toBeDefined();
    expect(screen.getByText('2. Methane is a gas at room temperature.')).toBeDefined();
    expect(screen.queryByRole('button', { name: 'Next page' })).toBeNull();
    expect(api.sent).toEqual([]);
    await expectAccessible(container);
  });

  it('asks for a new URL when the picture fails to load, then offers Try again', async () => {
    let version = 0;
    stubApi({
      [`GET ${JOB_PATH}/pages/1`]: () => {
        version += 1;
        return pageAnswer(1, version)();
      },
    });
    renderViewer();

    fireEvent.error(await screen.findByRole('img'));
    await waitFor(() => expect(screen.getByRole<HTMLImageElement>('img').src).toBe(url(1, 2)));
    fireEvent.error(screen.getByRole('img'));

    expect(await screen.findByText('Couldn’t load this page')).toBeDefined();
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
    await waitFor(() => expect(screen.getByRole<HTMLImageElement>('img').src).toBe(url(1, 3)));
  });

  it('offers Try again when the page URL can’t be had', async () => {
    let isDown = true;
    stubApi({
      [`GET ${JOB_PATH}/pages/1`]: () =>
        isDown
          ? errorResponse(422, 'IMPORT_PAGE_UNAVAILABLE', 'We couldn’t show this page.')
          : pageAnswer(1)(),
    });
    renderViewer();

    expect(await screen.findByText('Couldn’t load this page')).toBeDefined();
    isDown = false;
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByRole('img')).toBeDefined();
  });
});
