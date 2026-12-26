'use client';

import {
  type AttemptResult,
  attemptResultSchema,
  joinCodeSchema,
  type StudentSessionInfo,
} from '@gradify/shared';
import { Check, Clock, Info, KeyRound, TriangleAlert, WifiOff } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { type RefObject, useCallback, useEffect, useRef, useState } from 'react';
import { MessageCard } from '@/components/common/MessageCard';
import { Stage } from '@/components/layout/Stage';
import { Button } from '@/components/ui/button';
import { messageOf } from '@/features/auth/formErrors';
import { STUDENT_DONE, STUDENT_EXAM } from '@/features/exam/messages';
import { readResult, saveResult, wasDropped } from '@/features/exam/storage';
import { withToken } from '@/features/exam/useAttempt';
import { resolveSession } from '@/features/exam/useStudentSession';
import { getJoinedName, readSessionInfo } from '@/features/join/studentApi';
import { api, ApiError } from '@/lib/api';
import { cn } from '@/lib/utils';

// The result screen (docs/design: StyleCSubmitted; DESIGN-NOTES 2.3 row 20). Score only: the
// student never sees answers, keys or explanations here.

export interface DoneData {
  result: AttemptResult;
  examTitle: string;
  teacherName: string;
  /** The name the student joined with, when this tab still knows it. */
  name: string | null;
  /** Answers waiting in this tab were refused after time ran out. */
  dropped: boolean;
}

type DoneState =
  | { status: 'loading' }
  | { status: 'ready'; data: DoneData }
  /** No session or token in this tab. */
  | { status: 'rejoin' }
  | { status: 'error'; message: string };

const getResult = (token: string) =>
  api<AttemptResult>('/api/student/attempt/result', { token, schema: attemptResultSchema });

type Loaded =
  | { kind: 'ready'; data: DoneData }
  /** Not submitted yet, or not started: the exam page knows what to show. */
  | { kind: 'exam' }
  | { kind: 'rejoin' };

function toData(code: string, info: StudentSessionInfo, result: AttemptResult): DoneData {
  return {
    result,
    examTitle: info.examTitle,
    teacherName: info.teacherName,
    name: getJoinedName(code),
    dropped: wasDropped(result.attemptId),
  };
}

/** The cached result from submit or `attempt:submitted`, else GET /api/student/attempt/result. */
async function loadDone(code: string): Promise<Loaded> {
  const known = readSessionInfo(code);
  const cached = known && readResult(known.sessionId);
  if (known && cached) return { kind: 'ready', data: toData(code, known, cached) };

  let session: Awaited<ReturnType<typeof resolveSession>>;
  try {
    session = await resolveSession(code);
  } catch (error) {
    if (error instanceof ApiError) return { kind: 'rejoin' };
    throw error;
  }
  const { info, token } = session;
  try {
    const result = await withToken(info.sessionId, token, getResult);
    saveResult(info.sessionId, result);
    return { kind: 'ready', data: toData(code, info, result) };
  } catch (error) {
    if (error instanceof ApiError && (error.status === 409 || error.status === 404)) {
      return { kind: 'exam' };
    }
    if (error instanceof ApiError && error.status === 401) return { kind: 'rejoin' };
    throw error;
  }
}

/** /exam/[code]/done: Submitting… until the score is known, then Submitted or Time's up. */
export function DoneScreen({ code }: { code: string }) {
  const router = useRouter();
  const routerRef = useRef(router);
  useEffect(() => {
    routerRef.current = router;
  });
  const [state, setState] = useState<DoneState>({ status: 'loading' });
  const [round, setRound] = useState(0);
  const isCode = joinCodeSchema.safeParse(code).success;

  useEffect(() => {
    if (!isCode) return;
    let cancelled = false;
    loadDone(code).then(
      (loaded) => {
        if (cancelled) return;
        if (loaded.kind === 'exam') routerRef.current.replace(`/exam/${code}`);
        else if (loaded.kind === 'rejoin') setState({ status: 'rejoin' });
        else setState({ status: 'ready', data: loaded.data });
      },
      (error: unknown) => {
        if (!cancelled) setState({ status: 'error', message: messageOf(error) });
      },
    );
    return () => {
      cancelled = true;
    };
  }, [code, isCode, round]);

  const retry = useCallback(() => {
    setState({ status: 'loading' });
    setRound((n) => n + 1);
  }, []);

  if (!isCode || state.status === 'rejoin') {
    return (
      <Stage>
        <MessageCard
          icon={KeyRound}
          tone="info"
          title={STUDENT_EXAM.rejoin.title}
          description={STUDENT_EXAM.rejoin.body}
        >
          <Button asChild size="lg" className="w-full sm:w-auto">
            <Link href={isCode ? `/j/${code}` : '/join'}>{STUDENT_EXAM.rejoin.action}</Link>
          </Button>
        </MessageCard>
      </Stage>
    );
  }
  if (state.status === 'error') {
    return (
      <Stage>
        <MessageCard
          icon={WifiOff}
          tone="danger"
          title={STUDENT_EXAM.loadFailed}
          description={state.message}
        >
          <Button size="lg" onClick={retry} className="w-full sm:w-auto">
            {STUDENT_EXAM.retry}
          </Button>
        </MessageCard>
      </Stage>
    );
  }
  return (
    <Stage>
      <DoneCard data={state.status === 'ready' ? state.data : null} />
    </Stage>
  );
}

/** "12", or "12.5" for half marks. */
const formatPoints = (points: number) =>
  new Intl.NumberFormat('en', { maximumFractionDigits: 2 }).format(points);

const ICON_RING = 'mx-auto mb-[18px] flex size-16 items-center justify-center rounded-full';
const TITLE =
  'text-[24px] leading-tight font-extrabold tracking-[-0.02em] break-words outline-none';
const BODY = 'mt-2 text-[15px] leading-[1.55] break-words text-foreground-sub';

/** The card: Submitting… while `data` is null, then the result. */
export function DoneCard({ data }: { data: DoneData | null }) {
  const headingRef = useRef<HTMLHeadingElement>(null);
  // The card replaces "Submitting…" in place: the result's heading takes the focus.
  useEffect(() => {
    if (data) headingRef.current?.focus();
  }, [data]);

  return (
    <div className="w-full max-w-[560px] rounded-[24px] bg-card px-5 py-7 text-center shadow-popover md:px-12 md:py-11">
      {data === null ? (
        <div role="status">
          <span
            aria-hidden="true"
            className="mx-auto mb-[18px] block size-16 animate-spin rounded-full border-[5px] border-track border-t-sky motion-reduce:animate-none"
          />
          <h1 className={TITLE}>{STUDENT_DONE.submitting.title}</h1>
          <p className={BODY}>{STUDENT_DONE.submitting.body}</p>
        </div>
      ) : (
        <Result data={data} headingRef={headingRef} />
      )}
    </div>
  );
}

function Result({
  data: { result, examTitle, teacherName, name, dropped },
  headingRef,
}: {
  data: DoneData;
  headingRef: RefObject<HTMLHeadingElement | null>;
}) {
  const timeUp = result.reason === 'time_up';
  const isViolations = result.reason === 'violations';
  const score = formatPoints(result.score);
  const maxScore = formatPoints(result.maxScore);
  return (
    <>
      <span
        className={cn(
          ICON_RING,
          timeUp
            ? 'bg-amber-soft text-amber-text'
            : isViolations
              ? 'bg-info-soft text-info-text'
              : 'bg-success-soft text-success-text',
        )}
      >
        {timeUp ? (
          <Clock aria-hidden="true" className="size-[30px]" strokeWidth={1.8} />
        ) : isViolations ? (
          <Info aria-hidden="true" className="size-[30px]" strokeWidth={1.8} />
        ) : (
          <Check aria-hidden="true" className="size-[30px]" strokeWidth={2.6} />
        )}
      </span>
      <h1 ref={headingRef} tabIndex={-1} className={TITLE}>
        {timeUp
          ? STUDENT_DONE.timeUp.title
          : isViolations
            ? STUDENT_DONE.violations.title
            : STUDENT_DONE.submitted(name)}
      </h1>
      <p className={BODY}>
        {timeUp
          ? STUDENT_DONE.timeUp.body
          : isViolations
            ? STUDENT_DONE.violations.body
            : STUDENT_DONE.examLine(examTitle, teacherName)}
      </p>
      {dropped && (
        <p className="mt-4 flex items-start gap-2 rounded-xl bg-amber-soft px-4 py-3 text-left text-[14px] leading-normal font-medium break-words text-amber-text">
          <TriangleAlert aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
          {STUDENT_DONE.dropped}
        </p>
      )}
      <div className="mt-[26px] rounded-[18px] bg-surface p-[22px]">
        <h2 className="text-[13px] font-bold tracking-[0.08em] text-foreground-sub">
          {STUDENT_DONE.yourScore}
        </h2>
        <p className="sr-only">{STUDENT_DONE.scoreLabel(score, maxScore, result.percent)}</p>
        <div aria-hidden="true">
          <p className="mt-1.5 text-[44px] leading-[1.1] font-extrabold tracking-[-0.04em] break-words tabular-nums sm:text-[56px]">
            {score}
            <span className="text-[22px] text-muted-foreground sm:text-[26px]">
              {STUDENT_DONE.outOf(maxScore)}
            </span>
          </p>
          <p className="text-[16px] font-bold text-sky-text">
            {STUDENT_DONE.percent(result.percent)}
          </p>
        </div>
      </div>
      <p className="mt-5 text-[14px] leading-normal break-words text-muted-foreground">
        {STUDENT_DONE.footer}
      </p>
    </>
  );
}
