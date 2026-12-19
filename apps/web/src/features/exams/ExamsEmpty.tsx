import { FileText, Plus, SearchX } from 'lucide-react';
import Link from 'next/link';
import { EmptyState } from '@/components/common/EmptyState';
import { Button } from '@/components/ui/button';
import { EXAMS } from './messages';

interface ExamsEmptyProps {
  /** `none`: no exams at all. `tab`: none with this status. `search`: none match the text. */
  reason: keyof typeof EXAMS.empty;
}

/** In place of the exams when there is nothing to list. */
export function ExamsEmpty({ reason }: ExamsEmptyProps) {
  const { title, description } = EXAMS.empty[reason];
  return (
    <EmptyState
      icon={reason === 'search' ? SearchX : FileText}
      title={title}
      description={description}
    >
      {reason === 'none' && (
        <Button asChild>
          <Link href="/exams/new">
            <Plus aria-hidden="true" />
            {EXAMS.newExam}
          </Link>
        </Button>
      )}
    </EmptyState>
  );
}
