import { DEFAULT_MATCH_RULES, questionSchema } from '@gradify/shared';
import { type QuestionRow, toQuestionDTO } from './questions.serializer';

const row: QuestionRow = {
  id: '0193b3c4-5d6e-7f80-8a9b-0c1d2e3f4a5b',
  type: 'mcq',
  stem: 'Which is last in, first out?',
  options: [
    { id: 'o1', text: 'Queue' },
    { id: 'o2', text: 'Stack' },
  ],
  correct: { optionId: 'o2' },
  matchRules: { ...DEFAULT_MATCH_RULES },
  points: 2,
  explanation: null,
  source: 'import',
};

describe('toQuestionDTO', () => {
  it('returns exactly the fields of the shared question schema', () => {
    const dto = toQuestionDTO(row);

    expect(questionSchema.parse(dto)).toEqual(dto);
    expect(dto).toEqual(row);
  });

  it('copies only listed fields', () => {
    const leaky = { ...row, examId: 'secret-exam', position: 7, importConfidence: 0.6 };

    expect(toQuestionDTO(leaky)).toEqual(row);
  });
});
