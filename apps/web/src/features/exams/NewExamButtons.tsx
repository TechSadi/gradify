import { FileUp, Plus } from 'lucide-react';
import Link from 'next/link';
import { Button } from '@/components/ui/button';
import { EXAMS } from './messages';

/** The page actions of My exams and the dashboard. */
export function NewExamButtons() {
  return (
    <>
      <Button asChild variant="secondary">
        <Link href="/exams/new">
          <FileUp aria-hidden="true" />
          {EXAMS.importExam}
        </Link>
      </Button>
      <Button asChild>
        <Link href="/exams/new">
          <Plus aria-hidden="true" />
          {EXAMS.newExam}
        </Link>
      </Button>
    </>
  );
}
