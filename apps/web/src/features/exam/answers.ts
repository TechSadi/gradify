import type { AnswerResponse } from '@gradify/shared';

/** By question id. */
export type Answers = Readonly<Record<string, AnswerResponse | undefined>>;

/** An emptied text box is not an answer. */
export const isAnswered = (response: AnswerResponse | undefined): boolean =>
  response !== undefined && !('text' in response && response.text.trim() === '');
