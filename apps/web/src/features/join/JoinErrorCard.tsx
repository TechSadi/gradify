'use client';

import { Clock, Lock, type LucideIcon, SearchX, Users } from 'lucide-react';
import Link from 'next/link';
import { useEffect, useRef } from 'react';
import { MessageCard } from '@/components/common/MessageCard';
import { Button } from '@/components/ui/button';
import { JOIN_ERRORS } from './messages';

/** The join failures that replace the card (DESIGN-NOTES 2.1 row 7). */
export const JOIN_ERROR_CODES = [
  'CODE_NOT_FOUND',
  'EXAM_NOT_OPEN',
  'EXAM_CLOSED',
  'LATE_JOIN_OFF',
  'SESSION_FULL',
] as const;
export type JoinErrorCode = (typeof JOIN_ERROR_CODES)[number];

export interface JoinFailure {
  code: JoinErrorCode;
  /** Not open yet: the exam's title, when known. */
  examTitle?: string | null;
  /** Not open yet: ISO time it opens. */
  opensAt?: string | null;
  /** Full: the session's limit, when the API gives it. */
  maxStudents?: number | null;
}

// "Friday 12 December at 09:00", in the student's own time zone.
const DAY = new Intl.DateTimeFormat('en-GB', { weekday: 'long', day: 'numeric', month: 'long' });
const TIME = new Intl.DateTimeFormat('en-GB', {
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});

export function formatOpensAt(iso: string): string | null {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return null;
  return `${DAY.format(date).replace(',', '')} at ${TIME.format(date)}`;
}

interface Content {
  icon: LucideIcon;
  tone: 'info' | 'amber' | 'danger';
  title: string;
  body: string;
  action: string;
}

function contentOf(failure: JoinFailure): Content {
  switch (failure.code) {
    case 'CODE_NOT_FOUND':
      return { icon: SearchX, tone: 'danger', ...JOIN_ERRORS.notFound };
    case 'EXAM_NOT_OPEN': {
      const { title, action, unnamedExam } = JOIN_ERRORS.notOpen;
      const opensAt = failure.opensAt ? formatOpensAt(failure.opensAt) : null;
      const body = JOIN_ERRORS.notOpen.body(failure.examTitle || unnamedExam, opensAt);
      return { icon: Clock, tone: 'info', title, body, action };
    }
    case 'EXAM_CLOSED':
      return { icon: Lock, tone: 'amber', ...JOIN_ERRORS.closed };
    case 'LATE_JOIN_OFF':
      return { icon: Lock, tone: 'amber', ...JOIN_ERRORS.lateJoinOff };
    case 'SESSION_FULL': {
      const { title, action } = JOIN_ERRORS.full;
      const body = JOIN_ERRORS.full.body(failure.maxStudents ?? undefined);
      return { icon: Users, tone: 'amber', title, body, action };
    }
  }
}

interface JoinErrorCardProps {
  failure: JoinFailure;
  /** The primary button: back to the code step, or look the code up again. */
  onAction: () => void;
}

/** Wrong code, Not open yet, Closed, Late joining off and Full, in place of the join card. */
export function JoinErrorCard({ failure, onAction }: JoinErrorCardProps) {
  const heading = useRef<HTMLHeadingElement>(null);
  // The card replaces the step the student was on: announce it.
  useEffect(() => {
    heading.current?.focus();
  }, [failure]);
  const { icon, tone, title, body, action } = contentOf(failure);

  return (
    <MessageCard icon={icon} tone={tone} title={title} description={body} headingRef={heading}>
      <Button type="button" size="lg" onClick={onAction} className="w-full sm:w-auto">
        {action}
      </Button>
      <Button
        asChild
        variant="secondary"
        size="lg"
        className="w-full border-[1.5px] border-input-border font-semibold sm:w-auto"
      >
        <Link href="/">{JOIN_ERRORS.home}</Link>
      </Button>
    </MessageCard>
  );
}
