import type { AnswerResponse } from '../events';
import type { PublishedQuestion } from '../schemas/question';
import { normalize } from './normalize';

/** Marking needs the correct answers, so it only ever runs on the server. */

export interface QuestionGrade {
  questionId: string;
  isCorrect: boolean;
  pointsAwarded: number;
}

export interface AttemptGrade {
  score: number;
  maxScore: number;
  /** Rounded to a whole number. */
  percent: number;
  /** One per question of the version, in its order, answered or not. */
  questions: QuestionGrade[];
}

function isCorrect(question: PublishedQuestion, response: AnswerResponse): boolean {
  switch (question.type) {
    case 'mcq':
      return 'optionId' in response && response.optionId === question.correct.optionId;
    case 'true_false':
      return 'value' in response && response.value === question.correct.value;
    case 'fill_blank': {
      if (!('text' in response)) return false;
      const answer = normalize(response.text, question.matchRules);
      // An answer of only ignored punctuation says nothing, so it can't match another one.
      if (answer === '') return false;
      return question.correct.accepted.some(
        (accepted) => normalize(accepted, question.matchRules) === answer,
      );
    }
  }
}

/** All or nothing. No answer, or an answer meant for another type, gets 0. */
export function gradeQuestion(
  question: PublishedQuestion,
  response: AnswerResponse | undefined,
): QuestionGrade {
  const correct = response !== undefined && isCorrect(question, response);
  return {
    questionId: question.id,
    isCorrect: correct,
    pointsAwarded: correct ? question.points : 0,
  };
}

/** Rounded to a whole number; 0 when nothing could be scored. */
export function percentOf(score: number, maxScore: number): number {
  // Multiplying first keeps the division exact: 57 / 200 * 100 would round down.
  return maxScore === 0 ? 0 : Math.round((score * 100) / maxScore);
}

/** Marks an attempt against its own version. `responses` is keyed by question id. */
export function gradeAttempt(
  questions: readonly PublishedQuestion[],
  responses: ReadonlyMap<string, AnswerResponse>,
): AttemptGrade {
  const grades = questions.map((question) => gradeQuestion(question, responses.get(question.id)));
  const score = grades.reduce((total, { pointsAwarded }) => total + pointsAwarded, 0);
  const maxScore = questions.reduce((total, { points }) => total + points, 0);
  return {
    score,
    maxScore,
    percent: percentOf(score, maxScore),
    questions: grades,
  };
}
