import { Pause } from 'lucide-react';
import { BlockingOverlay } from './BlockingOverlay';
import { STUDENT_EXAM } from './messages';

const { paused: copy } = STUDENT_EXAM;

/**
 * "Paused by your teacher" over the exam (step 3.2, DESIGN-NOTES 4.7). It goes away when the
 * teacher resumes.
 */
export function PausedOverlay() {
  return <BlockingOverlay icon={Pause} title={copy.title} body={copy.body} />;
}
