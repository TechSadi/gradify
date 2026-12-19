'use client';

import { MAX_ACCEPTED_ANSWER_LENGTH, MAX_ACCEPTED_ANSWERS, type MatchRules } from '@gradify/shared';
import { X } from 'lucide-react';
import { useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Switch } from '@/components/ui/switch';
import { Field, fieldAria } from '@/features/auth/TextField';
import { cn } from '@/lib/utils';
import { ACCEPTED_CHIP } from './AcceptedAnswers';
import { EDITOR } from './messages';
import { addAccepted, type BlankQuestion, removeAccepted, withoutNul } from './questionDraft';

const RULES: readonly (keyof MatchRules)[] = [
  'caseSensitive',
  'ignoreAccents',
  'ignorePunctuation',
];

interface BlankEditorProps {
  question: BlankQuestion;
  onChange: (change: (question: BlankQuestion) => BlankQuestion) => void;
}

export function BlankEditor({ question, onChange }: BlankEditorProps) {
  const [text, setText] = useState('');
  const [isRepeated, setIsRepeated] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const accepted = question.correct?.accepted ?? [];
  const isFull = accepted.length >= MAX_ACCEPTED_ANSWERS;
  const id = (name: string) => `${question.id}-${name}`;

  const add = () => {
    if (text.trim() === '') return;
    const isNew = addAccepted(question, text) !== null;
    setIsRepeated(!isNew);
    if (!isNew) return;
    onChange((current) => addAccepted(current, text) ?? current);
    setText('');
  };
  const error = isRepeated ? EDITOR.acceptedRepeated : undefined;

  return (
    <>
      <Field
        id={id('accepted')}
        label={EDITOR.accepted}
        error={error}
        below={
          <p id={id('accepted-hint')} className="mt-1.5 text-meta text-muted-foreground">
            {isFull ? EDITOR.acceptedFull(MAX_ACCEPTED_ANSWERS) : EDITOR.acceptedHint}
          </p>
        }
      >
        {accepted.length > 0 && (
          <ul aria-label={EDITOR.accepted} className="mb-2 flex flex-wrap gap-2">
            {accepted.map((answer, index) => (
              <li key={answer} className={cn(ACCEPTED_CHIP, 'flex items-center py-0 pr-0')}>
                <span className="min-w-0 wrap-anywhere">{answer}</span>
                <button
                  type="button"
                  aria-label={EDITOR.removeAccepted(answer)}
                  onClick={() => {
                    onChange((current) => removeAccepted(current, index));
                    inputRef.current?.focus();
                  }}
                  className="flex size-11 shrink-0 items-center justify-center md:size-8"
                >
                  <X aria-hidden="true" className="size-3.5" />
                </button>
              </li>
            ))}
          </ul>
        )}
        <div className="flex gap-2">
          <Input
            ref={inputRef}
            id={id('accepted')}
            autoComplete="off"
            autoCapitalize="none"
            maxLength={MAX_ACCEPTED_ANSWER_LENGTH}
            // Not disabled: it has the focus when the last answer is added.
            readOnly={isFull}
            value={text}
            onChange={(event) => {
              setText(withoutNul(event.target.value));
              setIsRepeated(false);
            }}
            onKeyDown={(event) => {
              if (event.key !== 'Enter' || event.nativeEvent.isComposing) return;
              event.preventDefault();
              add();
            }}
            onBlur={add}
            {...fieldAria(id('accepted'), error, id('accepted-hint'))}
          />
          <Button
            variant="secondary"
            onClick={add}
            disabled={isFull}
            className="h-[46px] md:h-[46px]"
          >
            {EDITOR.addAccepted}
          </Button>
        </div>
      </Field>

      <fieldset>
        <legend className="mb-[7px] text-[13px] font-semibold">{EDITOR.rules}</legend>
        {RULES.map((rule) => (
          <div key={rule} className="flex min-h-11 items-center justify-between gap-3 md:min-h-9">
            <label htmlFor={id(rule)} className="text-body text-foreground-sub">
              {EDITOR[rule]}
            </label>
            <Switch
              id={id(rule)}
              checked={question.matchRules[rule]}
              onCheckedChange={(on) =>
                onChange((current) => ({
                  ...current,
                  matchRules: { ...current.matchRules, [rule]: on },
                }))
              }
            />
          </div>
        ))}
      </fieldset>
    </>
  );
}
