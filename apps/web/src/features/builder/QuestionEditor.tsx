'use client';

import { MAX_EXPLANATION_LENGTH, MAX_STEM_LENGTH, type QuestionDTO } from '@gradify/shared';
import { ArrowDown, ArrowUp } from 'lucide-react';
import { type ReactNode, useEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Field, fieldAria } from '@/features/auth/TextField';
import { BlankEditor } from './BlankEditor';
import { McqEditor } from './McqEditor';
import { EDITOR } from './messages';
import { hasValidPoints, parsePoints, withoutNul } from './questionDraft';

interface QuestionEditorProps {
  question: QuestionDTO;
  number: number;
  onChange: (change: (question: QuestionDTO) => QuestionDTO) => void;
  /** Only where questions can be reordered: shows Move up and Move down. */
  total?: number;
  onMove?: (by: -1 | 1) => void;
  /** The true/false choices, which look the same as outside the editor. */
  children?: ReactNode;
}

/** The fields of one question, in its card. Everything saves by itself. */
export function QuestionEditor({
  question,
  number,
  total,
  onChange,
  onMove,
  children,
}: QuestionEditorProps) {
  const stemRef = useRef<HTMLTextAreaElement>(null);
  // Kept as typed, so a half-typed or empty number stays in the field.
  const [points, setPoints] = useState(() =>
    Number.isNaN(question.points) ? '' : String(question.points),
  );
  const id = (name: string) => `${question.id}-${name}`;
  const isBlank = question.type === 'fill_blank';

  useEffect(() => {
    stemRef.current?.focus({ preventScroll: true });
    // focus() alone can leave it under the sticky header, when an editor above has just closed.
    stemRef.current?.scrollIntoView({ block: 'nearest' });
  }, []);

  return (
    <div className="mt-3 flex flex-col gap-4">
      <Field
        id={id('stem')}
        label={EDITOR.stem}
        below={
          isBlank && (
            <p id={id('stem-hint')} className="mt-1.5 text-meta text-muted-foreground">
              {EDITOR.blankHint}
            </p>
          )
        }
      >
        <Textarea
          ref={stemRef}
          // Its label stays below the sticky header when the editor opens.
          className="scroll-mt-24 md:scroll-mt-12"
          id={id('stem')}
          rows={2}
          maxLength={MAX_STEM_LENGTH}
          value={question.stem}
          onChange={(event) => {
            const stem = withoutNul(event.target.value);
            onChange((current) => ({ ...current, stem }));
          }}
          {...fieldAria(id('stem'), undefined, isBlank ? id('stem-hint') : undefined)}
        />
      </Field>

      {question.type === 'mcq' && (
        <McqEditor
          question={question}
          number={number}
          onChange={(change) =>
            onChange((current) => (current.type === 'mcq' ? change(current) : current))
          }
        />
      )}
      {question.type === 'fill_blank' && (
        <BlankEditor
          question={question}
          onChange={(change) =>
            onChange((current) => (current.type === 'fill_blank' ? change(current) : current))
          }
        />
      )}
      {children}

      <Field id={id('points')} label={EDITOR.points}>
        <Input
          id={id('points')}
          inputMode="numeric"
          autoComplete="off"
          maxLength={3}
          className="max-w-28"
          value={points}
          // The card's warnings say what is wrong.
          aria-invalid={hasValidPoints(question) ? undefined : true}
          aria-describedby={hasValidPoints(question) ? undefined : id('warnings')}
          onChange={(event) => {
            setPoints(event.target.value);
            const next = parsePoints(event.target.value);
            onChange((current) => ({ ...current, points: next }));
          }}
        />
      </Field>
      <Field id={id('explanation')} label={EDITOR.explanation} labelHint={EDITOR.explanationHint}>
        <Textarea
          id={id('explanation')}
          rows={2}
          maxLength={MAX_EXPLANATION_LENGTH}
          value={question.explanation ?? ''}
          onChange={(event) => {
            const explanation = withoutNul(event.target.value);
            onChange((current) => ({ ...current, explanation }));
          }}
        />
      </Field>

      {/* The way to reorder without dragging (WCAG 2.2, 2.5.7). */}
      {onMove && (
        <div className="flex flex-wrap gap-2">
          <Button variant="secondary" size="sm" disabled={number === 1} onClick={() => onMove(-1)}>
            <ArrowUp aria-hidden="true" />
            {EDITOR.moveUp}
          </Button>
          <Button
            variant="secondary"
            size="sm"
            disabled={number === total}
            onClick={() => onMove(1)}
          >
            <ArrowDown aria-hidden="true" />
            {EDITOR.moveDown}
          </Button>
        </div>
      )}
    </div>
  );
}
