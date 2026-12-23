// @vitest-environment jsdom
import type { ImportDraftView } from '@gradify/shared';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { ApiError } from '@/lib/api';
import { expectAccessible } from '@/test/axe';
import { DraftCard, type DraftActions } from './DraftCard';
import { BLANK_DRAFT, FLAGGED_DRAFT, MCQ_DRAFT } from './importFixtures';

function renderCard(draft: ImportDraftView, overrides: Partial<DraftActions> = {}) {
  const actions: DraftActions = {
    update: vi.fn(async () => draft),
    approve: vi.fn(async () => ({ ...draft, status: 'approved' })),
    ...overrides,
  };
  const onSelect = vi.fn();
  const onRemove = vi.fn();
  const view = render(
    <DraftCard
      draft={draft}
      number={2}
      isSelected={false}
      actions={actions}
      onSelect={onSelect}
      onRemove={onRemove}
    />,
  );
  return { ...view, actions, onSelect, onRemove };
}

/** The flag pills; none when there is nothing to check. */
const pills = () => {
  const list = screen.queryByRole('list', { name: 'Things to check' });
  return list
    ? within(list)
        .getAllByRole('listitem')
        .map((item) => item.textContent)
    : [];
};

describe('DraftCard', () => {
  it('shows the number, type and the correct answer, with no pill when nothing needs checking', async () => {
    const { container } = renderCard(MCQ_DRAFT);
    expect(screen.getByRole('heading', { level: 3 }).textContent).toBe('02 · Multiple choice');
    expect(pills()).toEqual([]);
    expect(screen.queryByText('Looks good')).toBeNull();
    expect(screen.queryByText(/Confidence/)).toBeNull();
    expect(screen.getByText('Which of these is an alkane?')).toBeDefined();
    expect(screen.getByRole<HTMLInputElement>('radio', { name: 'Propane' }).checked).toBe(true);
    expect(screen.getByRole('button', { name: 'Approve question 2' })).toBeDefined();
    await expectAccessible(container);
  });

  it('shows one warning pill per flag, and a missing answer only as the builder’s warning', () => {
    renderCard(FLAGGED_DRAFT);
    expect(pills()).toEqual(['Check OCR text']);
    expect(screen.queryByText('No answer key found')).toBeNull();
    expect(screen.getByText('Choose the correct answer.')).toBeDefined();
  });

  it('asks for an accepted answer on a blank with none, without a pill', () => {
    renderCard({ ...BLANK_DRAFT, correct: null, flags: ['no_answer'] });
    expect(pills()).toEqual([]);
    expect(screen.getByText('Add at least one accepted answer.')).toBeDefined();
  });

  it('drops the warning border once the missing answer is chosen', async () => {
    renderCard({ ...FLAGGED_DRAFT, flags: ['no_answer'] });
    const article = screen.getByRole('article');
    expect(article.className).toContain('border-amber');
    await userEvent.click(screen.getByRole('radio', { name: 'True' }));
    await waitFor(() => expect(article.className).not.toContain('border-amber'));
  });

  it.each([
    ['low_confidence', 'Low confidence'],
    ['ambiguous_type', 'Check question type'],
    ['duplicate', 'Possible duplicate'],
    ['duplicate_options', 'Repeated options'],
    ['too_long', 'Text too long'],
  ] as const)('words the %s flag', (flag, text) => {
    renderCard({ ...MCQ_DRAFT, flags: [flag] });
    expect(pills()[0]).toBe(text);
  });

  it('saves a correct answer picked on the card at once', async () => {
    const { actions } = renderCard(FLAGGED_DRAFT);
    await userEvent.click(screen.getByRole('radio', { name: 'True' }));
    await waitFor(() => expect(actions.update).toHaveBeenCalledOnce());
    expect(actions.update).toHaveBeenCalledWith(
      FLAGGED_DRAFT.id,
      expect.objectContaining({ correct: { value: true }, stem: FLAGGED_DRAFT.stem }),
    );
    expect(screen.queryByText('Choose the correct answer.')).toBeNull();
  });

  it('saves typed text after a pause, from the builder’s editor without Move buttons', async () => {
    const { actions } = renderCard(MCQ_DRAFT);
    await userEvent.click(screen.getByRole('button', { name: 'Edit question 2' }));
    expect(screen.queryByRole('button', { name: 'Move up' })).toBeNull();
    const stem = screen.getByRole('textbox', { name: 'Question text' });
    await userEvent.type(stem, '?');
    expect(actions.update).not.toHaveBeenCalled();
    await waitFor(() => expect(actions.update).toHaveBeenCalledOnce());
    expect(actions.update).toHaveBeenCalledWith(
      MCQ_DRAFT.id,
      expect.objectContaining({ stem: 'Which of these is an alkane??' }),
    );
    expect(screen.getByRole('button', { name: 'Done question 2' })).toBeDefined();
  });

  it('says when an edit is not saved, and tries again', async () => {
    const update = vi
      .fn()
      .mockRejectedValueOnce(new ApiError('INTERNAL_ERROR', 'Oops.', 500))
      .mockResolvedValueOnce(FLAGGED_DRAFT);
    renderCard(FLAGGED_DRAFT, { update });
    await userEvent.click(screen.getByRole('radio', { name: 'False' }));
    expect((await screen.findByRole('alert')).textContent).toContain('Not saved. Oops.');
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
    await waitFor(() => expect(screen.queryByRole('alert')).toBeNull());
    expect(update).toHaveBeenCalledTimes(2);
  });

  it('approves', async () => {
    const { actions } = renderCard(MCQ_DRAFT);
    await userEvent.click(screen.getByRole('button', { name: 'Approve question 2' }));
    expect(actions.approve).toHaveBeenCalledWith(MCQ_DRAFT.id);
  });

  it('shows Approved instead of the button once approved', () => {
    renderCard({ ...BLANK_DRAFT, status: 'approved' });
    expect(screen.queryByRole('button', { name: /Approve/ })).toBeNull();
    expect(screen.getByText('Approved')).toBeDefined();
  });

  it('shows the issues the API returns when it refuses to approve', async () => {
    const approve = vi.fn(async () => {
      throw new ApiError('IMPORT_DRAFT_INVALID', 'Fix this question before approving it.', 422, {
        issues: ['Add at least 2 options.'],
      });
    });
    renderCard(MCQ_DRAFT, { approve });
    await userEvent.click(screen.getByRole('button', { name: 'Approve question 2' }));
    expect(await screen.findByText('Add at least 2 options.')).toBeDefined();
  });

  it('asks the screen to remove it, and selects it when used', async () => {
    const { onRemove, onSelect } = renderCard(MCQ_DRAFT);
    const card = screen.getByRole('article', { name: 'Question 2' });
    await userEvent.click(within(card).getByRole('button', { name: 'Remove question 2' }));
    expect(onRemove).toHaveBeenCalledWith(MCQ_DRAFT.id);
    expect(onSelect).toHaveBeenCalledWith(MCQ_DRAFT.id);
  });
});
