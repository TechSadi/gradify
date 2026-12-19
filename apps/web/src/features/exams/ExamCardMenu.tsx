'use client';

import type { ExamDTO } from '@gradify/shared';
import { Copy, Ellipsis, Trash2 } from 'lucide-react';
import { useRef } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { messageOf } from '@/features/auth/formErrors';
import { useDuplicateExam } from './api';
import { EXAMS } from './messages';

interface ExamCardMenuProps {
  exam: ExamDTO;
  /** Asks for confirmation, then gives the focus back to the menu's button. */
  onDelete: (menuButton: HTMLElement | null) => void;
}

/** The "⋯" of a card: Duplicate and Delete. */
export function ExamCardMenu({ exam, onDelete }: ExamCardMenuProps) {
  const duplicate = useDuplicateExam();
  const buttonRef = useRef<HTMLButtonElement>(null);

  const onDuplicate = () =>
    duplicate.mutate(
      { id: exam.id },
      {
        onSuccess: (copy) => toast.success(EXAMS.duplicated(copy.title)),
        onError: (error) => toast.error(messageOf(error)),
      },
    );

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          ref={buttonRef}
          variant="ghost"
          size="icon"
          aria-label={EXAMS.menu.label(exam.title)}
          // Lines the dots up with the card's padding.
          className="-my-2.5 -mr-3 text-muted-foreground"
        >
          <Ellipsis aria-hidden="true" className="size-5" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuItem onSelect={onDuplicate} disabled={duplicate.isPending}>
          <Copy aria-hidden="true" />
          {EXAMS.menu.duplicate}
        </DropdownMenuItem>
        <DropdownMenuItem variant="danger" onSelect={() => onDelete(buttonRef.current)}>
          <Trash2 aria-hidden="true" />
          {EXAMS.menu.delete}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
