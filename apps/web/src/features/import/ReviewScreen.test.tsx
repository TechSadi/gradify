// @vitest-environment jsdom
import { ERROR_MESSAGES, type ImportJobView } from '@gradify/shared';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { expectAccessible } from '@/test/axe';
import { EXAM, errorResponse, jsonResponse } from '@/test/fixtures';
import { renderWithQuery, stubApi } from '@/test/render';
import {
  BLANK_DRAFT,
  DRAFTS,
  DRAFTS_PATH,
  FLAGGED_DRAFT,
  JOB_PATH,
  MCQ_DRAFT,
  reviewJob,
} from './importFixtures';
import { ReviewScreen } from './ReviewScreen';

const push = vi.fn();
vi.mock('next/navigation', () => ({ useRouter: () => ({ push, replace: vi.fn() }) }));

afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

const PAGE = () =>
  jsonResponse(200, {
    url: 'https://f003.backblazeb2.com/file/uploads/page.png',
    expiresAt: '2026-12-22T10:10:00.000Z',
  });

function stub(drafts = DRAFTS, extra: Parameters<typeof stubApi>[0] = {}) {
  return stubApi({
    [`GET ${DRAFTS_PATH}`]: () => jsonResponse(200, { drafts }),
    [`GET ${JOB_PATH}/pages/1`]: PAGE,
    [`GET ${JOB_PATH}/pages/2`]: PAGE,
    ...extra,
  });
}

const renderScreen = (job: ImportJobView = reviewJob()) =>
  renderWithQuery(<ReviewScreen job={job} />);

const footerText = () => screen.getByText(/questions? approved/).textContent;

describe('ReviewScreen', () => {
  it('shows the banner, the original page and the drafts, with the footer', async () => {
    stub();
    const { container } = renderScreen();

    expect(
      screen.getByText('We found 3 questions. 1 needs your attention before you can add it.'),
    ).toBeDefined();
    expect(await screen.findAllByRole('article')).toHaveLength(3);
    expect(screen.getByRole('heading', { name: 'Original · page 1 of 2' })).toBeDefined();
    expect(footerText()).toBe('0 of 3 questions approved');
    expect(
      screen.getByRole<HTMLButtonElement>('button', { name: 'Add 0 questions to exam' }).disabled,
    ).toBe(true);
    await expectAccessible(container);
  });

  it('moves the viewer to the page of the card used', async () => {
    stub();
    renderScreen();
    const third = await screen.findByRole('article', { name: 'Question 3' });
    await userEvent.click(within(third).getByText('The formula of water is _____.'));
    expect(await screen.findByRole('heading', { name: 'Original · page 2 of 2' })).toBeDefined();
    expect(third.getAttribute('aria-current')).toBe('true');
  });

  it('counts approved drafts and words the Add button', async () => {
    stub([{ ...MCQ_DRAFT, status: 'approved' }, FLAGGED_DRAFT, BLANK_DRAFT], {
      [`POST ${DRAFTS_PATH}/${BLANK_DRAFT.id}/approve`]: () =>
        jsonResponse(200, { ...BLANK_DRAFT, status: 'approved' }),
    });
    renderScreen();

    expect(await screen.findByRole('button', { name: 'Add 1 question to exam' })).toBeDefined();
    expect(footerText()).toBe('1 of 3 questions approved');
    await userEvent.click(screen.getByRole('button', { name: 'Approve question 3' }));
    expect(await screen.findByRole('button', { name: 'Add 2 questions to exam' })).toBeDefined();
    expect(footerText()).toBe('2 of 3 questions approved');
  });

  it('approves all remaining and says how many need fixing', async () => {
    const api = stub(DRAFTS, {
      [`POST ${DRAFTS_PATH}/approve-all`]: () =>
        jsonResponse(200, {
          approved: 2,
          needsFixing: 1,
          drafts: [
            { ...MCQ_DRAFT, status: 'approved' },
            FLAGGED_DRAFT,
            { ...BLANK_DRAFT, status: 'approved' },
          ],
        }),
    });
    renderScreen();

    await userEvent.click(await screen.findByRole('button', { name: 'Approve all remaining' }));

    expect(await screen.findByText('Approved 2 questions. 1 needs fixing first.')).toBeDefined();
    expect(footerText()).toBe('2 of 3 questions approved');
    expect(
      api.sent.filter(({ route }) => route === `POST ${DRAFTS_PATH}/approve-all`),
    ).toHaveLength(1);
  });

  it('leaves out the second sentence when nothing needs fixing', async () => {
    stub([MCQ_DRAFT], {
      [`POST ${DRAFTS_PATH}/approve-all`]: () =>
        jsonResponse(200, {
          approved: 1,
          needsFixing: 0,
          drafts: [{ ...MCQ_DRAFT, status: 'approved' }],
        }),
    });
    renderScreen(reviewJob({ draftCount: 1, needsAttention: 0 }));
    await userEvent.click(await screen.findByRole('button', { name: 'Approve all remaining' }));
    expect(await screen.findByText('Approved 1 question.')).toBeDefined();
    expect(footerText()).toBe('1 of 1 question approved');
  });

  it('adds the approved questions and opens the builder', async () => {
    const api = stub([{ ...MCQ_DRAFT, status: 'approved' }, FLAGGED_DRAFT], {
      [`POST ${JOB_PATH}/add-to-exam`]: () => jsonResponse(200, { added: 1, examId: EXAM.id }),
    });
    renderScreen();

    await userEvent.click(await screen.findByRole('button', { name: 'Add 1 question to exam' }));

    await waitFor(() => expect(push).toHaveBeenCalledWith(`/exams/${EXAM.id}/edit`));
    expect(api.sent.some(({ route }) => route === `POST ${JOB_PATH}/add-to-exam`)).toBe(true);
  });

  it('says so when a limit is reached', async () => {
    stub([{ ...MCQ_DRAFT, status: 'approved' }], {
      [`POST ${JOB_PATH}/add-to-exam`]: () =>
        errorResponse(403, 'LIMIT_REACHED', ERROR_MESSAGES.LIMIT_REACHED),
    });
    renderScreen();

    await userEvent.click(await screen.findByRole('button', { name: 'Add 1 question to exam' }));

    expect(await screen.findByText(ERROR_MESSAGES.LIMIT_REACHED)).toBeDefined();
    expect(push).not.toHaveBeenCalled();
  });

  it('removes a draft after asking, and says so', async () => {
    stub(DRAFTS, {
      [`DELETE ${DRAFTS_PATH}/${FLAGGED_DRAFT.id}`]: () => new Response(null, { status: 204 }),
    });
    renderScreen();

    await userEvent.click(await screen.findByRole('button', { name: 'Remove question 2' }));
    const dialog = screen.getByRole('dialog', { name: 'Remove this question?' });
    await userEvent.click(within(dialog).getByRole('button', { name: 'Remove question' }));

    expect(await screen.findByText('Question 2 removed.')).toBeDefined();
    expect(screen.getAllByRole('article')).toHaveLength(2);
    expect(footerText()).toBe('0 of 2 questions approved');
  });

  it('offers Try again when the drafts can’t be loaded', async () => {
    let isDown = true;
    stubApi({
      [`GET ${DRAFTS_PATH}`]: () =>
        isDown
          ? errorResponse(500, 'INTERNAL_ERROR', 'Oops.')
          : jsonResponse(200, { drafts: DRAFTS }),
      [`GET ${JOB_PATH}/pages/1`]: PAGE,
    });
    renderScreen();

    expect(await screen.findByText('Couldn’t load the questions')).toBeDefined();
    isDown = false;
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findAllByRole('article')).toHaveLength(3);
  });

  it('says a failed import stopped early, with Retry while allowed', async () => {
    const api = stub(DRAFTS, {
      [`POST ${JOB_PATH}/retry`]: () => jsonResponse(200, reviewJob({ status: 'queued' })),
    });
    renderScreen(reviewJob({ status: 'failed', errorCode: 'IMPORT_FAILED', canRetry: true }));

    expect(
      screen.getByText(
        'This import stopped early. These are the questions found before it stopped.',
      ),
    ).toBeDefined();
    await userEvent.click(screen.getByRole('button', { name: 'Retry' }));
    await waitFor(() =>
      expect(api.sent.some(({ route }) => route === `POST ${JOB_PATH}/retry`)).toBe(true),
    );
  });
});
