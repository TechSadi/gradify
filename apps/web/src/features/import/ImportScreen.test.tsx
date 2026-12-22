// @vitest-environment jsdom
import { DEFAULT_DELIVERY, type ExamDetailDTO } from '@gradify/shared';
import { screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { expectAccessible } from '@/test/axe';
import { errorResponse, EXAM, jsonResponse } from '@/test/fixtures';
import { renderWithQuery, stubApi } from '@/test/render';
import { ImportScreen } from './ImportScreen';

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn() }) }));

afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

const DETAIL: ExamDetailDTO = {
  ...EXAM,
  title: 'Organic Chemistry, Quiz 1',
  instructions: null,
  delivery: DEFAULT_DELIVERY,
  questions: [],
};

describe('ImportScreen', () => {
  it('shows the exam, the three steps with Upload current, and the drop zone', async () => {
    stubApi({ [`GET /api/exams/${EXAM.id}`]: () => jsonResponse(200, DETAIL) });
    const { container } = renderWithQuery(<ImportScreen examId={EXAM.id} />);

    expect(screen.getByRole('heading', { level: 1, name: 'Import questions' })).toBeDefined();
    expect(await screen.findByText('Exams / Organic Chemistry, Quiz 1')).toBeDefined();

    const steps = within(screen.getByRole('list', { name: 'Import steps' })).getAllByRole(
      'listitem',
    );
    expect(steps.map((step) => step.textContent)).toEqual([
      '1Upload',
      '2Processing',
      '3Review questions',
    ]);
    expect(steps[0]!.getAttribute('aria-current')).toBe('step');
    expect(steps[1]!.getAttribute('aria-current')).toBeNull();
    expect(screen.getByText('Drop your exam paper here')).toBeDefined();
    await expectAccessible(container);
  });

  it('still lets the teacher upload when the exam can’t be loaded', async () => {
    stubApi({
      [`GET /api/exams/${EXAM.id}`]: () => errorResponse(500, 'INTERNAL_ERROR'),
    });
    renderWithQuery(<ImportScreen examId={EXAM.id} />);

    expect(screen.getByText('Exams')).toBeDefined();
    expect(screen.getByRole('button', { name: 'Choose file' })).toBeDefined();
  });
});
