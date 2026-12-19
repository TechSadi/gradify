'use client';

import {
  type Announcements,
  closestCenter,
  DndContext,
  type DragEndEvent,
  KeyboardSensor,
  type Modifier,
  PointerSensor,
  useSensor,
  useSensors,
} from '@dnd-kit/core';
import {
  SortableContext,
  sortableKeyboardCoordinates,
  verticalListSortingStrategy,
} from '@dnd-kit/sortable';
import type { ExamIssue, QuestionDTO } from '@gradify/shared';
import { useMemo, useRef } from 'react';
import type { BuilderStore } from './builderStore';
import { REORDER } from './messages';
import { QuestionCard } from './QuestionCard';

/** A little movement before a drag starts, so a click on the handle is not one. */
const DRAG_DISTANCE_PX = 4;

const keepInColumn: Modifier = ({ transform }) => ({ ...transform, x: 0 });

interface QuestionListProps {
  questions: readonly QuestionDTO[];
  issues: readonly ExamIssue[];
  editingId: string | null;
  store: BuilderStore;
  onToggle: (id: string) => void;
  onDuplicate: (id: string) => void;
  onDelete: (id: string) => void;
}

/** The question cards, reordered by mouse, touch or keyboard from their handles. */
export function QuestionList({
  questions,
  issues,
  editingId,
  store,
  onToggle,
  onDuplicate,
  onDelete,
}: QuestionListProps) {
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: DRAG_DISTANCE_PX } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );
  const ids = useMemo(() => questions.map(({ id }) => id), [questions]);
  const warnings = useMemo(() => {
    const byQuestion = new Map<string, string>();
    for (const { questionId, message } of issues) {
      if (!questionId) continue;
      const before = byQuestion.get(questionId);
      byQuestion.set(questionId, before ? `${before}\n${message}` : message);
    }
    return byQuestion;
  }, [issues]);

  const positionOf = (id: string | number) => ids.indexOf(String(id)) + 1;
  const overId = useRef<string | number | null>(null);
  const announcements: Announcements = {
    onDragStart: ({ active }) => {
      overId.current = active.id;
      return REORDER.pickedUp(positionOf(active.id));
    },
    onDragOver: ({ over }) => {
      // Right after the start a question is over itself: that would replace "Picked up".
      if (!over || over.id === overId.current) return undefined;
      overId.current = over.id;
      return REORDER.movedTo(positionOf(over.id), ids.length);
    },
    onDragEnd: ({ over }) =>
      over ? REORDER.dropped(positionOf(over.id), ids.length) : REORDER.cancelled,
    onDragCancel: () => REORDER.cancelled,
  };

  const onDragEnd = ({ active, over }: DragEndEvent) => {
    if (over) store.moveQuestion(String(active.id), ids.indexOf(String(over.id)));
  };

  return (
    <DndContext
      id="questions"
      sensors={sensors}
      collisionDetection={closestCenter}
      modifiers={[keepInColumn]}
      onDragEnd={onDragEnd}
      accessibility={{
        announcements,
        screenReaderInstructions: { draggable: REORDER.instructions },
      }}
    >
      <SortableContext items={ids} strategy={verticalListSortingStrategy}>
        {questions.map((question, index) => (
          <QuestionCard
            key={question.id}
            question={question}
            number={index + 1}
            total={questions.length}
            warnings={warnings.get(question.id) ?? ''}
            isEditing={question.id === editingId}
            store={store}
            onToggle={onToggle}
            onDuplicate={onDuplicate}
            onDelete={onDelete}
          />
        ))}
      </SortableContext>
    </DndContext>
  );
}
