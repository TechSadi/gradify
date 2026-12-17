import { MAX_EXAM_TITLE_LENGTH } from '../constants';

const COPY_SUFFIX = ' (copy)';

/** The title a duplicated exam starts with, within the title limit. */
export function copyTitle(title: string): string {
  return title.slice(0, MAX_EXAM_TITLE_LENGTH - COPY_SUFFIX.length).trimEnd() + COPY_SUFFIX;
}
