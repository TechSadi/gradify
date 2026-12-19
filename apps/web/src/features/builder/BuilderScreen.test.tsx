// @vitest-environment jsdom
import type { DraftQuestion, ExamDetailDTO } from '@gradify/shared';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { expectAccessible } from '@/test/axe';
import {
  BLANK,
  errorResponse,
  EXAM,
  EXAM_DETAIL,
  jsonResponse,
  MCQ,
  questionId,
  TRUE_FALSE,
} from '@/test/fixtures';
import { renderWithQuery, stubApi } from '@/test/render';
import { BuilderScreen } from './BuilderScreen';
import { newQuestion } from './questionDraft';

const toast = vi.hoisted(() => ({ error: vi.fn(), success: vi.fn() }));
vi.mock('sonner', () => ({ toast }));
const push = vi.hoisted(() => vi.fn());
vi.mock('next/navigation', () => ({ useRouter: () => ({ push }) }));

// Each test drives the whole screen, which takes over 5 s when every suite runs at once.
vi.setConfig({ testTimeout: 15_000 });

afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

const DETAIL = EXAM_DETAIL;
const PATH = `/api/exams/${EXAM.id}`;
const QUESTIONS = `${PATH}/questions`;
const ok = () => new Response(null, { status: 204 });
/** Answers as the API does: with the question as sent. */
const echo =
  (id: string, status = 200) =>
  (body: unknown) =>
    jsonResponse(status, { ...(body as DraftQuestion), id, source: 'manual' });

/** The builder with these questions, and an API that accepts everything. */
async function openBuilder(
  changes: Partial<ExamDetailDTO> = {},
  answers: Parameters<typeof stubApi>[0] = {},
) {
  const exam = { ...DETAIL, ...changes };
  const { sent } = stubApi({
    [`GET ${PATH}`]: () => jsonResponse(200, exam),
    [`PATCH ${QUESTIONS}/order`]: ok,
    [`PATCH ${PATH}/delivery`]: ok,
    ...Object.fromEntries(
      exam.questions.flatMap(({ id }) => [
        [`PATCH ${QUESTIONS}/${id}`, echo(id)],
        [`DELETE ${QUESTIONS}/${id}`, ok],
      ]),
    ),
    ...answers,
  });
  const view = renderWithQuery(<BuilderScreen examId={EXAM.id} />);
  await screen.findByRole('heading', { level: 1, name: exam.title });
  const bodiesOf = (route: string) =>
    sent.filter((call) => call.route === route).map(({ body }) => body);
  return { ...view, ue: userEvent.setup(), sent, bodiesOf };
}

const card = (number: number) => screen.getByRole('article', { name: `Question ${number}` });
const button = (name: string) => screen.getByRole<HTMLButtonElement>('button', { name });
const radio = (number: number, name: string) =>
  within(card(number)).getByRole<HTMLInputElement>('radio', { name });
const stems = () =>
  screen.getAllByRole('article').map((article) => article.querySelector('p')?.textContent);
const checklist = () => screen.getByRole('region', { name: 'Publish checklist' }).textContent;
/** Not the only status: drag and drop announces itself in another one. */
const saveStatus = () => screen.getByText(/^Draft · /).textContent;
const statusIs = (text: string) =>
  waitFor(() => expect(saveStatus()).toBe(text), { timeout: 3_000 });

describe('BuilderScreen', () => {
  it('shows the exam as in the mockup', async () => {
    const { container } = await openBuilder();

    expect(screen.getByRole('link', { name: 'Exams' }).getAttribute('href')).toBe('/exams');
    expect(saveStatus()).toBe('Draft · saved');
    expect(screen.getByRole('main').textContent).toContain('3 questions4 points15 minutes');
    expect(card(1).textContent).toContain('Multiple choice·1 pt');
    expect(card(3).textContent).toContain('Fill in the blank·2 pts');
    expect(card(3).textContent).toContain('Accepted:log nlogn');
    expect(radio(1, 'Stack').checked).toBe(true);
    expect(radio(2, 'True').checked).toBe(true);
    expect(checklist()).toContain('Ready to publish');
    expect(button('Import Coming soon').disabled).toBe(true);
    const link = (name: string) => screen.getByRole('link', { name }).getAttribute('href');
    expect(link('Preview')).toBe(`/exams/${EXAM.id}/preview`);
    expect(link('Publish')).toBe(`/exams/${EXAM.id}/publish`);
    await expectAccessible(container);
  });

  it('opens the preview and the publish page once the last edit is saved', async () => {
    let finish = () => {};
    const { ue, bodiesOf } = await openBuilder(
      {},
      {
        [`PATCH ${PATH}/delivery`]: () =>
          new Promise((resolve) => {
            finish = () => resolve(ok());
          }),
      },
    );
    await ue.click(screen.getByRole('switch', { name: 'Shuffle options' }));
    await ue.click(screen.getByRole('link', { name: 'Publish' }));

    // At once, and without leaving yet.
    expect(bodiesOf(`PATCH ${PATH}/delivery`)).toHaveLength(1);
    expect(push).not.toHaveBeenCalled();
    finish();
    await waitFor(() => expect(push).toHaveBeenCalledWith(`/exams/${EXAM.id}/publish`));

    await ue.click(screen.getByRole('link', { name: 'Preview' }));
    await waitFor(() => expect(push).toHaveBeenCalledWith(`/exams/${EXAM.id}/preview`));
  });

  it('stays in the builder when the last edit can’t be saved', async () => {
    const { ue } = await openBuilder(
      {},
      { [`PATCH ${PATH}/delivery`]: () => errorResponse(500, 'INTERNAL_ERROR', 'Oops.') },
    );
    await ue.click(screen.getByRole('switch', { name: 'Shuffle options' }));
    await ue.click(screen.getByRole('link', { name: 'Publish' }));

    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('Oops.'));
    expect(push).not.toHaveBeenCalled();
    expect(screen.getByText('Draft · not saved')).toBeDefined();
  });

  it('marks imported questions', async () => {
    await openBuilder({ questions: [{ ...MCQ, source: 'import' }] });
    expect(card(1).textContent).toContain('From PDF');
    expect(checklist()).toContain('Imported questions reviewed');
  });

  it('can load again after an error', async () => {
    let isDown = true;
    stubApi({
      [`GET ${PATH}`]: () =>
        isDown ? errorResponse(500, 'INTERNAL_ERROR', 'Oops.') : jsonResponse(200, DETAIL),
    });
    renderWithQuery(<BuilderScreen examId={EXAM.id} />);
    expect(await screen.findByText('We couldn’t load this exam')).toBeDefined();
    isDown = false;
    await userEvent.click(button('Try again'));
    expect(await screen.findByRole('heading', { level: 1, name: DETAIL.title })).toBeDefined();
  });

  it('changes the correct answer from the card, and saves it', async () => {
    const { ue, bodiesOf } = await openBuilder();
    await ue.click(radio(1, 'Heap'));
    expect(radio(1, 'Stack').checked).toBe(false);
    expect(saveStatus()).toBe('Draft · saving…');
    await statusIs('Draft · saved');

    const { id: _id, source: _source, ...draft } = MCQ;
    expect(bodiesOf(`PATCH ${QUESTIONS}/${MCQ.id}`)).toEqual([
      { ...draft, correct: { optionId: 'o3' } },
    ]);

    await ue.click(radio(2, 'False'));
    await statusIs('Draft · saved');
    expect(bodiesOf(`PATCH ${QUESTIONS}/${TRUE_FALSE.id}`)).toMatchObject([
      { correct: { value: false } },
    ]);
  });

  it('edits a multiple choice question', async () => {
    const { ue, bodiesOf, container } = await openBuilder({ questions: [MCQ] });
    await ue.click(button('Edit question 1'));
    const stem = screen.getByRole('textbox', { name: 'Question text' });
    expect(document.activeElement).toBe(stem);
    await expectAccessible(container);

    await ue.clear(stem);
    await ue.click(stem);
    await ue.paste('Which is first in, first out?');
    await ue.click(radio(1, 'Option 1 is correct'));
    await ue.click(button('Remove option 3'));
    await ue.click(button('Add option'));
    await waitFor(() =>
      expect(document.activeElement).toBe(screen.getByRole('textbox', { name: 'Option 3' })),
    );
    expect(card(1).textContent).toContain('Fill in or remove the empty option.');
    await ue.keyboard('Tree');
    await ue.type(screen.getByRole('textbox', { name: /^Explanation/ }), 'FIFO');
    await statusIs('Draft · saved');

    expect(bodiesOf(`PATCH ${QUESTIONS}/${MCQ.id}`).at(-1)).toMatchObject({
      stem: 'Which is first in, first out?',
      correct: { optionId: 'o1' },
      options: [{ text: 'Queue' }, { text: 'Stack' }, { text: 'Tree' }],
      explanation: 'FIFO',
    });
  });

  it('keeps between two and six options', async () => {
    const { ue } = await openBuilder({ questions: [MCQ] });
    await ue.click(button('Edit question 1'));
    for (let count = 3; count < 6; count++) await ue.click(button('Add option'));
    expect(screen.queryByRole('button', { name: 'Add option' })).toBeNull();
    for (let count = 6; count > 2; count--) await ue.click(button(`Remove option ${count}`));
    expect(button('Remove option 1').disabled).toBe(true);
  });

  it('edits accepted answers and match rules', async () => {
    const { ue, bodiesOf, container } = await openBuilder({ questions: [BLANK] });
    await ue.click(button('Edit question 1'));
    const input = screen.getByRole('textbox', { name: 'Accepted answers' });
    await ue.type(input, 'LOG N{Enter}');
    expect(screen.getByText('That answer is already accepted.')).toBeDefined();
    await expectAccessible(container);
    await ue.clear(input);
    await ue.type(input, 'lg n{Enter}');
    // Leaving the field adds the answer too.
    await ue.type(input, 'ln n');
    await ue.click(button('Remove “logn”'));
    await ue.click(screen.getByRole('switch', { name: 'Capital letters must match' }));
    await statusIs('Draft · saved');

    expect(bodiesOf(`PATCH ${QUESTIONS}/${BLANK.id}`).at(-1)).toMatchObject({
      correct: { accepted: ['log n', 'lg n', 'ln n'] },
      matchRules: { caseSensitive: true, ignoreAccents: true, ignorePunctuation: false },
    });
  });

  it('flags points that can’t be saved, and still saves the rest', async () => {
    const { ue, bodiesOf } = await openBuilder({ questions: [BLANK] });
    await ue.click(button('Edit question 1'));
    const points = screen.getByRole('textbox', { name: 'Points' });
    await ue.clear(points);
    expect(points.getAttribute('aria-invalid')).toBe('true');
    expect(checklist()).toContain('1 question needs points from 1 to 100');
    await ue.type(screen.getByRole('textbox', { name: 'Question text' }), '!');
    await statusIs('Draft · saved');
    expect(bodiesOf(`PATCH ${QUESTIONS}/${BLANK.id}`).at(-1)).toMatchObject({
      stem: `${BLANK.stem}!`,
      points: 2,
    });

    await ue.type(points, '5');
    await statusIs('Draft · saved');
    expect(bodiesOf(`PATCH ${QUESTIONS}/${BLANK.id}`).at(-1)).toMatchObject({ points: 5 });
    expect(screen.getByRole('main').textContent).toContain('1 question5 points');
  });

  it.each([
    ['Multiple choice', 'mcq'],
    ['True / False', 'true_false'],
    ['Fill in the blank', 'fill_blank'],
  ] as const)('adds a question: %s', async (label, type) => {
    const { ue, bodiesOf } = await openBuilder(
      { questions: [] },
      { [`POST ${QUESTIONS}`]: echo(questionId(9), 201) },
    );
    expect(screen.getByRole('heading', { name: 'No questions yet' })).toBeDefined();
    expect(checklist()).toContain('Add at least one question.');

    await ue.click(button('Add question'));
    await ue.click(await screen.findByRole('menuitem', { name: label }));

    const stem = await screen.findByRole('textbox', { name: 'Question text' });
    await waitFor(() => expect(document.activeElement).toBe(stem));
    expect(bodiesOf(`POST ${QUESTIONS}`)).toEqual([newQuestion(type)]);
    expect(checklist()).toContain('1 question needs text');
    expect(checklist()).toContain('1 question needs an answer key');
  });

  it('says why a question can’t be added', async () => {
    const { ue } = await openBuilder(
      {},
      { [`POST ${QUESTIONS}`]: () => errorResponse(400, 'VALIDATION_ERROR', 'Too many.') },
    );
    await ue.click(button('Add question'));
    await ue.click(await screen.findByRole('menuitem', { name: 'True / False' }));
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('Too many.'));
    expect(screen.getAllByRole('article')).toHaveLength(3);
    expect(button('Add question').disabled).toBe(false);
  });

  it('puts a copy after the original, with what was just typed', async () => {
    const { ue, sent } = await openBuilder(
      {},
      {
        [`POST ${QUESTIONS}/${MCQ.id}/duplicate`]: () =>
          jsonResponse(201, { ...MCQ, id: questionId(9) }),
      },
    );
    await ue.click(radio(1, 'Heap'));
    await ue.click(button('Duplicate question 1'));
    await waitFor(() => expect(screen.getAllByRole('article')).toHaveLength(4));
    expect(within(card(2)).getByRole('textbox', { name: 'Question text' })).toBeDefined();
    // Saved first, without waiting for the pause.
    expect(sent.slice(1).map(({ route }) => route)).toEqual([
      `PATCH ${QUESTIONS}/${MCQ.id}`,
      `POST ${QUESTIONS}/${MCQ.id}/duplicate`,
    ]);
  });

  it('asks before it deletes a question', async () => {
    const { ue, sent } = await openBuilder();
    await ue.click(button('Delete question 2'));
    const dialog = await screen.findByRole('dialog', { name: 'Delete this question?' });
    await ue.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    expect(screen.getAllByRole('article')).toHaveLength(3);

    await ue.click(button('Delete question 2'));
    await ue.click(await screen.findByRole('button', { name: 'Delete question' }));
    await waitFor(() => expect(stems()).toEqual([MCQ.stem, BLANK.stem]));
    expect(sent.at(-1)?.route).toBe(`DELETE ${QUESTIONS}/${TRUE_FALSE.id}`);
    await waitFor(() =>
      expect(document.activeElement).toBe(screen.getByRole('heading', { level: 1 })),
    );
  });

  it('moves questions without dragging', async () => {
    const { ue, bodiesOf } = await openBuilder();
    await ue.click(button('Edit question 3'));
    expect(button('Move down').disabled).toBe(true);
    await ue.click(button('Move up'));
    await ue.click(button('Move up'));
    expect(button('Move up').disabled).toBe(true);
    await ue.click(button('Done question 1'));
    expect(stems()).toEqual([BLANK.stem, MCQ.stem, TRUE_FALSE.stem]);
    await statusIs('Draft · saved');
    expect(bodiesOf(`PATCH ${QUESTIONS}/order`)).toEqual([
      { questionIds: [BLANK.id, MCQ.id, TRUE_FALSE.id] },
    ]);
  });

  it('saves the delivery settings; auto-submit stays on', async () => {
    const { ue, bodiesOf } = await openBuilder();
    const setting = (name: string) => screen.getByRole<HTMLButtonElement>('switch', { name });
    expect(setting('Auto-submit at time limit').disabled).toBe(true);
    expect(setting('Auto-submit at time limit').getAttribute('aria-checked')).toBe('true');
    await ue.click(screen.getByRole('radio', { name: 'Scheduled' }));
    await ue.click(setting('Shuffle options'));
    await ue.click(setting('Allow late joining'));
    await statusIs('Draft · saved');
    expect(bodiesOf(`PATCH ${PATH}/delivery`).at(-1)).toEqual({
      ...DETAIL.delivery,
      mode: 'scheduled',
      shuffleQuestions: true,
      shuffleOptions: false,
      allowLateJoin: false,
    });
  });

  it('changes the exam details from Settings', async () => {
    const { ue, bodiesOf } = await openBuilder(
      {},
      {
        [`PATCH ${PATH}`]: () =>
          jsonResponse(200, { ...EXAM, title: 'Final quiz', timeLimitSec: 1_800 }),
      },
    );
    await ue.click(button('Settings'));
    const dialog = await screen.findByRole('dialog', { name: 'Exam details' });
    await expectAccessible(dialog);
    const title = within(dialog).getByRole('textbox', { name: 'Exam title' });
    const time = within(dialog).getByRole('textbox', { name: 'Time limit' });
    await ue.clear(title);
    await ue.click(within(dialog).getByRole('button', { name: 'Save' }));
    expect(await within(dialog).findByText('Add an exam title.')).toBeDefined();

    await ue.type(title, 'Final quiz');
    await ue.clear(time);
    await ue.type(time, '30');
    await ue.click(within(dialog).getByRole('button', { name: 'Save' }));
    expect(await screen.findByRole('heading', { level: 1, name: 'Final quiz' })).toBeDefined();
    expect(screen.getByRole('main').textContent).toContain('30 minutes');
    expect(bodiesOf(`PATCH ${PATH}`)).toEqual([{ title: 'Final quiz', timeLimitSec: 1_800 }]);
  });

  it('says when a change is not saved, warns before leaving, and can try again', async () => {
    let isDown = true;
    const { ue, bodiesOf } = await openBuilder(
      {},
      {
        [`PATCH ${QUESTIONS}/${MCQ.id}`]: (body) =>
          isDown ? errorResponse(500, 'INTERNAL_ERROR') : echo(MCQ.id)(body),
      },
    );
    const leave = () => !fireEvent(window, new Event('beforeunload', { cancelable: true }));
    await ue.click(radio(1, 'Heap'));
    expect(leave()).toBe(false);
    await statusIs('Draft · not saved');
    expect(radio(1, 'Heap').checked).toBe(true);
    expect(leave()).toBe(true);

    isDown = false;
    await ue.click(button('Try again'));
    await statusIs('Draft · saved');
    expect(leave()).toBe(false);
    expect(bodiesOf(`PATCH ${QUESTIONS}/${MCQ.id}`).at(-1)).toMatchObject({
      correct: { optionId: 'o3' },
    });
  });

  it('saves at once when the page closes or refreshes', async () => {
    const { ue, bodiesOf } = await openBuilder();
    await ue.click(radio(1, 'Heap'));
    fireEvent(window, new Event('pagehide'));
    expect(bodiesOf(`PATCH ${QUESTIONS}/${MCQ.id}`)).toHaveLength(1);
    expect(vi.mocked(fetch).mock.lastCall?.[1]).toMatchObject({ keepalive: true });
  });

  it('saves when the teacher goes to another screen', async () => {
    const { ue, bodiesOf, unmount } = await openBuilder();
    await ue.click(radio(1, 'Heap'));
    unmount();
    await waitFor(() => expect(bodiesOf(`PATCH ${QUESTIONS}/${MCQ.id}`)).toHaveLength(1));
  });

  it('loads the latest version when another tab changed the exam', async () => {
    let questions = DETAIL.questions;
    const { ue } = await openBuilder(
      {},
      {
        [`GET ${PATH}`]: () => jsonResponse(200, { ...DETAIL, questions }),
        [`PATCH ${QUESTIONS}/${MCQ.id}`]: () => errorResponse(404, 'NOT_FOUND'),
      },
    );
    questions = [TRUE_FALSE, BLANK];
    await ue.click(radio(1, 'Heap'));
    await waitFor(() => expect(stems()).toEqual([TRUE_FALSE.stem, BLANK.stem]), { timeout: 3_000 });
    expect(toast.error).toHaveBeenCalledExactlyOnceWith(
      'This exam was changed in another tab. Here is the latest version.',
    );
    expect(saveStatus()).toBe('Draft · saved');
  });
});
