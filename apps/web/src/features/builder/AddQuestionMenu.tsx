'use client';

import { QUESTION_TYPES, type QuestionType } from '@gradify/shared';
import { CircleDot, type LucideIcon, Plus, TextCursorInput, ToggleLeft } from 'lucide-react';
import { useRef } from 'react';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { BUILDER, QUESTION_TYPE_LABELS } from './messages';

const ICONS: Record<QuestionType, LucideIcon> = {
  mcq: CircleDot,
  true_false: ToggleLeft,
  fill_blank: TextCursorInput,
};

interface AddQuestionMenuProps {
  disabled: boolean;
  onAdd: (type: QuestionType) => void;
}

export function AddQuestionMenu({ disabled, onAdd }: AddQuestionMenuProps) {
  const hasChosen = useRef(false);
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="soft" size="sm" disabled={disabled} className="rounded-[10px] text-body">
          <Plus aria-hidden="true" />
          {BUILDER.add}
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="end"
        onCloseAutoFocus={(event) => {
          // The new question takes the focus, not this button.
          if (hasChosen.current) event.preventDefault();
          hasChosen.current = false;
        }}
      >
        {QUESTION_TYPES.map((type) => {
          const Icon = ICONS[type];
          return (
            <DropdownMenuItem
              key={type}
              onSelect={() => {
                hasChosen.current = true;
                onAdd(type);
              }}
            >
              <Icon aria-hidden="true" />
              {QUESTION_TYPE_LABELS[type]}
            </DropdownMenuItem>
          );
        })}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
