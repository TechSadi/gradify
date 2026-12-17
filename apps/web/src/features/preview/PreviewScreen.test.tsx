// @vitest-environment jsdom
import { DEFAULT_DELIVERY, type ExamDetailDTO } from '@gradify/shared';
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { expectAccessible } from '@/test/axe';
import { errorResponse, EXAM_DETAIL, jsonResponse } from '@/test/fixtures';
import { renderWithQuery, stubApi } from '@/test/render';
import { PreviewScreen } from './PreviewScreen';

const toast = vi.hoisted(() => vi.fn());
vi.mock('sonner', () => ({ toast }));

afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

const GET = `GET /api/exams/${EXAM_DETAIL.id}`;

async function openPreview(changes: Partial<ExamDetailDTO> = {}) {
  const { sent } = stubApi({ [GET]: () => jsonResponse(200, { ...EXAM_DETAIL, ...changes }) });
  const view = renderWithQuery(<PreviewScreen examId={EXAM_DETAIL.id} />);
  await screen.findByRole('heading', { level: 1, name: 'Which structure is LIFO?' });
  return { ...view, sent, ue: userEvent.setup() };
}

const button = (name: string) => screen.getByRole<HTMLButtonElement>('button', { name });
const radio = (name: string) => screen.getByRole<HTMLInputElement>('radio', { name });
const progress = () =>
  screen.getByRole('progressbar', { name: 'Questions answered' }).getAttribute('aria-valuenow');

describe('PreviewScreen', () => {
  it('shows the exam as students see it, without the answers', async () => {
    const { container } = await openPreview();

    expect(screen.getByText('This is what students see. Nothing is saved.')).toBeDefined();
    expect(screen.getByRole('link', { name: 'Back to questions' }).getAttribute('href')).toBe(
      `/exams/${EXAM_DETAIL.id}/edit`,
    );
    expect(screen.getByText('Data Structures quiz')).toBeDefined();
    expect(screen.getByText('Question 1 of 3 · Multiple choice')).toBeDefined();
    expect(screen.getByRole('timer', { name: 'Time left' }).textContent).toBe('15:00');
    expect(screen.getByText('Monitored exam · tab changes are recorded')).toBeDefined();
    expect(screen.getAllByRole<HTMLInputElement>('radio').map(({ checked }) => checked)).toEqual([
      false,
      false,
      false,
    ]);
    expect(button('Previous').disabled).toBe(true);
    await expectAccessible(container);
  });

  it('can be tried: answers, flags and moving around send nothing', async () => {
    const { ue, sent, container } = await openPreview();

    await ue.click(radio('Queue'));
    await ue.click(button('Flag for review'));
    expect(button('Flagged').getAttribute('aria-pressed')).toBe('true');
    expect(progress()).toBe('1');

    await ue.click(button('Next'));
    const second = screen.getByRole('heading', { level: 1, name: 'A tree is a graph.' });
    expect(document.activeElement).toBe(second);
    expect(screen.getByText('Question 2 of 3 · True / False')).toBeDefined();
    expect(button('Question 1, answered, flagged')).toBeDefined();
    expect(button('Question 2, not answered').getAttribute('aria-current')).toBe('step');
    // With the keyboard.
    await ue.click(radio('True'));
    await ue.keyboard('{ArrowDown}');
    expect(radio('False').checked).toBe(true);

    await ue.click(button('Next'));
    const blank = screen.getByRole('textbox', { name: 'Your answer' });
    await ue.type(blank, 'log n');
    expect(progress()).toBe('3');
    await expectAccessible(container);
    await ue.clear(blank);
    await ue.type(blank, ' ');
    expect(progress()).toBe('2');

    await ue.click(button('Review and submit'));
    expect(toast).toHaveBeenCalledWith('This is a preview, so there is nothing to submit.');

    await ue.click(button('Question 1, answered, flagged'));
    expect(radio('Queue').checked).toBe(true);
    await ue.click(button('Flagged'));
    expect(button('Question 1, answered')).toBeDefined();
    expect(sent.map(({ route }) => route)).toEqual([GET]);
  });

  it('has no monitoring notice when monitoring is off', async () => {
    await openPreview({ delivery: { ...DEFAULT_DELIVERY, monitoring: 'off' } });
    expect(screen.queryByText(/Monitored exam/)).toBeNull();
  });

  it('asks for questions when there are none', async () => {
    stubApi({ [GET]: () => jsonResponse(200, { ...EXAM_DETAIL, questions: [] }) });
    const { container } = renderWithQuery(<PreviewScreen examId={EXAM_DETAIL.id} />);

    expect(await screen.findByRole('heading', { name: 'No questions yet' })).toBeDefined();
    expect(screen.getByRole('link', { name: 'Back to questions' })).toBeDefined();
    await expectAccessible(container);
  });

  it('says when the exam can’t be loaded', async () => {
    stubApi({ [GET]: () => errorResponse(404, 'NOT_FOUND', 'We couldn’t find that.') });
    renderWithQuery(<PreviewScreen examId={EXAM_DETAIL.id} />);
    expect(await screen.findByText('We couldn’t find that.')).toBeDefined();
  });
});
