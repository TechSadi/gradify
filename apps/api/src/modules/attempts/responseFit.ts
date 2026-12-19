import type { AnswerResponse, PublishedQuestion } from '@gradify/shared';

/**
 * Whether a response has the shape of the question's type, and a multiple choice response names
 * one of that question's options. A blank answer may be empty: that clears it.
 */
export function responseFits(question: PublishedQuestion, response: AnswerResponse): boolean {
  switch (question.type) {
    case 'mcq':
      return 'optionId' in response && question.options.some(({ id }) => id === response.optionId);
    case 'true_false':
      return 'value' in response;
    case 'fill_blank':
      return 'text' in response;
  }
}
