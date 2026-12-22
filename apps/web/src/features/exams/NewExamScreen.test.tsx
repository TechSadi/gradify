// @vitest-environment jsdom
import { DEFAULT_DELIVERY, type ExamDetailDTO } from '@gradify/shared';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { expectAccessible } from '@/test/axe';
import { errorResponse, EXAM, jsonResponse } from '@/test/fixtures';
import { renderWithQuery, stubApi } from '@/test/render';
import { NewExamScreen } from './NewExamScreen';

const push = vi.hoisted(() => vi.fn());
vi.mock('next/navigation', () => ({ useRouter: () => ({ push }) }));

afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

const NEW_ID = '0193b3c4-5d6e-7f80-8a9b-000000000009';
const created = () => jsonResponse(201, { ...EXAM, id: NEW_ID });
const listOf =
  (...exams: unknown[]) =>
  () =>
    jsonResponse(200, exams);
const DETAIL: ExamDetailDTO = {
  ...EXAM,
  instructions: 'No calculators.',
  delivery: DEFAULT_DELIVERY,
  questions: [],
};

const field = (name: string | RegExp) => screen.getByRole<HTMLInputElement>('textbox', { name });
const submit = () => screen.getByRole('button', { name: 'Create exam' });

describe('NewExamScreen', () => {
  it('creates an exam from scratch and opens the builder', async () => {
    const ue = userEvent.setup();
    const { bodyOf } = stubApi({ 'GET /api/exams': listOf(EXAM), 'POST /api/exams': created });
    const { container } = renderWithQuery(<NewExamScreen />);

    expect(
      screen.getByRole<HTMLInputElement>('radio', { name: 'Start from scratch' }).checked,
    ).toBe(true);
    await ue.type(field('Exam title'), ' Quiz 1 ');
    await ue.type(field('Course or class'), 'CHEM 210');
    await ue.type(field('Time limit'), '20');
    await ue.type(field(/^Instructions for students/), 'Answer all questions.');
    await expectAccessible(container);
    await ue.click(submit());

    await waitFor(() => expect(push).toHaveBeenCalledWith(`/exams/${NEW_ID}/edit`));
    expect(bodyOf('POST /api/exams')).toEqual({
      title: 'Quiz 1',
      course: 'CHEM 210',
      timeLimitSec: 1_200,
      instructions: 'Answer all questions.',
    });
    // Until the builder is there, so a second click can't create another one.
    expect(submit()).toHaveProperty('disabled', true);
  });

  it('asks for a title and a time limit', async () => {
    const ue = userEvent.setup();
    const { sent } = stubApi({ 'GET /api/exams': listOf() });
    renderWithQuery(<NewExamScreen />);

    await ue.click(submit());

    expect(await screen.findByText('Add an exam title.')).toBeDefined();
    expect(screen.getByText('Set a time limit between 1 minute and 8 hours.')).toBeDefined();
    expect(document.activeElement).toBe(field('Exam title'));
    expect(sent.map(({ route }) => route)).toEqual(['GET /api/exams']);
  });

  it.each(['0', '481', '1.5', 'abc', '-5'])('refuses a time limit of "%s"', async (minutes) => {
    const ue = userEvent.setup();
    stubApi({ 'GET /api/exams': listOf() });
    renderWithQuery(<NewExamScreen />);

    await ue.type(field('Exam title'), 'Quiz');
    await ue.type(field('Time limit'), minutes);
    await ue.click(submit());

    expect(await screen.findByText('Set a time limit between 1 minute and 8 hours.')).toBeDefined();
  });

  it('shows why the API refused, and stays', async () => {
    const ue = userEvent.setup();
    stubApi({
      'GET /api/exams': listOf(),
      'POST /api/exams': () => errorResponse(500, 'INTERNAL_ERROR', 'Something went wrong.'),
    });
    renderWithQuery(<NewExamScreen />);

    await ue.type(field('Exam title'), 'Quiz');
    await ue.type(field('Time limit'), '20');
    await ue.click(submit());

    expect((await screen.findByRole('alert')).textContent).toBe('Something went wrong.');
    expect(push).not.toHaveBeenCalled();
  });

  it('keeps Duplicate off without exams, and Import on', async () => {
    stubApi({ 'GET /api/exams': listOf() });
    renderWithQuery(<NewExamScreen />);

    expect(await screen.findByText('You have no exams to duplicate yet.')).toBeDefined();
    const option = (name: string) => screen.getByRole<HTMLInputElement>('radio', { name });
    expect(option('Import PDF or Word').disabled).toBe(false);
    expect(screen.queryByText('Coming soon')).toBeNull();
    expect(option('Duplicate an exam').disabled).toBe(true);
  });

  it('creates the exam, then opens the upload when importing', async () => {
    const ue = userEvent.setup();
    const { bodyOf } = stubApi({ 'GET /api/exams': listOf(EXAM), 'POST /api/exams': created });
    const { container } = renderWithQuery(<NewExamScreen />);

    await ue.click(screen.getByRole('radio', { name: 'Import PDF or Word' }));
    expect(
      screen.getByRole<HTMLInputElement>('radio', { name: 'Import PDF or Word' }).checked,
    ).toBe(true);
    expect(screen.queryByRole('button', { name: 'Create exam' })).toBeNull();
    const next = screen.getByRole('button', { name: 'Continue to upload' });
    expect(next.textContent).toBe('Continue to upload→');
    await expectAccessible(container);

    await ue.type(field('Exam title'), 'Quiz 1');
    await ue.type(field('Time limit'), '20');
    await ue.click(next);

    await waitFor(() => expect(push).toHaveBeenCalledWith(`/exams/${NEW_ID}/import`));
    expect(bodyOf('POST /api/exams')).toMatchObject({ title: 'Quiz 1', timeLimitSec: 1_200 });
    expect(next).toHaveProperty('disabled', true);
  });

  it('duplicates an exam, sending only what was changed', async () => {
    const ue = userEvent.setup();
    const { bodyOf } = stubApi({
      'GET /api/exams': listOf(EXAM),
      [`GET /api/exams/${EXAM.id}`]: () => jsonResponse(200, DETAIL),
      [`POST /api/exams/${EXAM.id}/duplicate`]: created,
    });
    const { container } = renderWithQuery(<NewExamScreen />);
    await screen.findByText(/^Reuse one of your past exams/);

    await ue.click(screen.getByRole('radio', { name: 'Duplicate an exam' }));
    await ue.click(submit());
    expect(await screen.findByText('Choose an exam to duplicate.')).toBeDefined();

    await ue.selectOptions(screen.getByRole('combobox', { name: 'Exam to duplicate' }), EXAM.id);
    await waitFor(() => expect(field('Exam title').value).toBe(`${EXAM.title} (copy)`));
    expect(screen.queryByText('Choose an exam to duplicate.')).toBeNull();
    expect(field('Course or class').value).toBe('CHEM 210');
    expect(field('Time limit').value).toBe('20');
    expect(field(/^Instructions/).value).toBe('No calculators.');
    await expectAccessible(container);

    await ue.clear(field('Exam title'));
    await ue.type(field('Exam title'), 'Quiz 2');
    await ue.clear(field('Course or class'));
    await ue.click(submit());

    await waitFor(() => expect(push).toHaveBeenCalledWith(`/exams/${NEW_ID}/edit`));
    expect(bodyOf(`POST /api/exams/${EXAM.id}/duplicate`)).toEqual({
      title: 'Quiz 2',
      course: null,
    });
  });

  it('empties the copied details when starting from scratch after all', async () => {
    const ue = userEvent.setup();
    stubApi({
      'GET /api/exams': listOf(EXAM),
      [`GET /api/exams/${EXAM.id}`]: () => jsonResponse(200, DETAIL),
    });
    renderWithQuery(<NewExamScreen />);
    await screen.findByText(/^Reuse one of your past exams/);

    await ue.click(screen.getByRole('radio', { name: 'Duplicate an exam' }));
    await ue.selectOptions(await screen.findByRole('combobox'), EXAM.id);
    await waitFor(() => expect(field('Exam title').value).not.toBe(''));
    await ue.click(screen.getByRole('radio', { name: 'Start from scratch' }));

    expect(field('Exam title').value).toBe('');
    expect(screen.queryByRole('combobox')).toBeNull();
  });

  it('says when the chosen exam can’t be loaded', async () => {
    const ue = userEvent.setup();
    stubApi({
      'GET /api/exams': listOf(EXAM),
      [`GET /api/exams/${EXAM.id}`]: () =>
        errorResponse(404, 'NOT_FOUND', 'We couldn’t find that.'),
    });
    renderWithQuery(<NewExamScreen />);
    await screen.findByText(/^Reuse one of your past exams/);

    await ue.click(screen.getByRole('radio', { name: 'Duplicate an exam' }));
    const source = screen.getByRole<HTMLSelectElement>('combobox');
    await ue.selectOptions(source, EXAM.id);

    expect(await screen.findByText('We couldn’t find that.')).toBeDefined();
    expect(source.value).toBe('');
  });
});
