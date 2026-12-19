'use client';

import { MAX_MCQ_OPTIONS, MAX_OPTION_LENGTH, MIN_MCQ_OPTIONS } from '@gradify/shared';
import { Plus, X } from 'lucide-react';
import { useRef } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { CorrectRadio } from './AnswerChoices';
import { EDITOR, QUESTION } from './messages';
import {
  addOption,
  type McqQuestion,
  removeOption,
  setOptionText,
  withoutNul,
} from './questionDraft';

interface McqEditorProps {
  question: McqQuestion;
  number: number;
  onChange: (change: (question: McqQuestion) => McqQuestion) => void;
}

export function McqEditor({ question, number, onChange }: McqEditorProps) {
  const listRef = useRef<HTMLDivElement>(null);
  const { options, correct } = question;

  /** After React has drawn the new list. */
  const focusOption = (index: number) =>
    requestAnimationFrame(() =>
      listRef.current?.querySelectorAll<HTMLInputElement>('input[type="text"]')[index]?.focus(),
    );

  const add = () => {
    onChange(addOption);
    focusOption(options.length);
  };
  const remove = (id: string, index: number) => {
    onChange((current) => removeOption(current, id));
    focusOption(Math.max(0, index - 1));
  };

  return (
    <div>
      <p className="text-[13px] font-semibold">
        {EDITOR.options}{' '}
        <span className="font-medium text-muted-foreground">{EDITOR.optionsHint}</span>
      </p>
      <div
        ref={listRef}
        role="radiogroup"
        aria-label={QUESTION.correct(number)}
        className="mt-[7px] flex flex-col gap-2"
      >
        {options.map(({ id, text }, index) => (
          <div key={id} className="flex items-center gap-1">
            <label className="relative flex size-11 shrink-0 cursor-pointer items-center justify-center rounded-[10px] has-focus-visible:outline-2 has-focus-visible:outline-ring">
              <CorrectRadio
                name={question.id}
                checked={correct?.optionId === id}
                onSelect={() => onChange((current) => ({ ...current, correct: { optionId: id } }))}
                label={EDITOR.markCorrect(index + 1)}
              />
            </label>
            <Input
              type="text"
              aria-label={EDITOR.option(index + 1)}
              placeholder={EDITOR.option(index + 1)}
              autoComplete="off"
              maxLength={MAX_OPTION_LENGTH}
              value={text}
              onChange={(event) => {
                const next = withoutNul(event.target.value);
                onChange((current) => setOptionText(current, id, next));
              }}
            />
            <Button
              variant="ghost"
              size="icon"
              aria-label={EDITOR.removeOption(index + 1)}
              disabled={options.length <= MIN_MCQ_OPTIONS}
              onClick={() => remove(id, index)}
            >
              <X aria-hidden="true" />
            </Button>
          </div>
        ))}
      </div>
      {options.length < MAX_MCQ_OPTIONS && (
        <Button variant="secondary" size="sm" onClick={add} className="mt-2.5">
          <Plus aria-hidden="true" />
          {EDITOR.addOption}
        </Button>
      )}
    </div>
  );
}
