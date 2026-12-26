'use client';

import {
  type AttemptResult,
  SERVER_EVENTS,
  type ServerToClientEvents,
  type StudentAttempt,
  type StudentSessionInfo,
} from '@gradify/shared';
import { Hourglass, Info, KeyRound, LoaderCircle, WifiOff } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useRef, useState } from 'react';
import { ConnectionBanner } from '@/components/common/ConnectionBanner';
import { MessageCard } from '@/components/common/MessageCard';
import { Stage } from '@/components/layout/Stage';
import { Button } from '@/components/ui/button';
import { JoinErrorCard } from '@/features/join/JoinErrorCard';
import { type AppSocket, createSocket, type SocketFatalCode } from '@/lib/socket';
import { unlockOnFirstGesture } from '@/lib/sound';
import { useConnection } from '@/lib/useConnection';
import { ExamView } from './ExamView';
import { STUDENT_EXAM } from './messages';
import { enterFullscreen, exitFullscreen } from './monitoring/fullscreen';
import { FullscreenOverlay } from './monitoring/FullscreenOverlay';
import { useFullscreen } from './monitoring/useFullscreen';
import { useMonitoring } from './monitoring/useMonitoring';
import { MuteToggle } from './MuteToggle';
import type { QueuedAnswer } from './offlineQueue';
import { PausedOverlay } from './PausedOverlay';
import { ReplacedCard } from './ReplacedCard';
import { SaveStatus } from './SaveStatus';
import { StartScreen } from './StartScreen';
// Not lazy: a student may first open it with no connection, when its code couldn't be downloaded.
import { SubmitDialog } from './SubmitDialog';
import { StaticTimerPill, TimerPill } from './TimerPill';
import { useAnswer, type WatchData } from './useAnswer';
import { useAttempt } from './useAttempt';
import { useFlags } from './useFlags';
import { useSubmit } from './useSubmit';
import { runAtServerTime, serverClock, useClockSync } from './useServerClock';
import { useStudentSession } from './useStudentSession';

function Loading() {
  return (
    <div
      role="status"
      className="flex min-h-dvh items-center justify-center gap-2.5 text-body text-foreground-sub"
    >
      <LoaderCircle aria-hidden="true" className="size-5 animate-spin motion-reduce:animate-none" />
      {STUDENT_EXAM.loading}
    </div>
  );
}

function Rejoin({ code }: { code: string }) {
  const href = /^\d{6}$/.test(code) ? `/j/${code}` : '/join';
  return (
    <Stage homeLink>
      <MessageCard
        icon={KeyRound}
        tone="info"
        title={STUDENT_EXAM.rejoin.title}
        description={STUDENT_EXAM.rejoin.body}
      >
        <Button asChild size="lg" className="w-full sm:w-auto">
          <Link href={href}>{STUDENT_EXAM.rejoin.action}</Link>
        </Button>
      </MessageCard>
    </Stage>
  );
}

function Replaced() {
  return (
    <Stage homeLink>
      <ReplacedCard />
    </Stage>
  );
}

/** A few seconds less than the time limit still counts as the full time (joining at the start). */
const LATE_JOIN_SLACK_MS = 5_000;

/**
 * A live student who joined after the start gets the session's end as their deadline
 * (docs/ARCHITECTURE.md, Late join), so less than the time limit.
 */
function joinedLate(info: StudentSessionInfo, attempt: StudentAttempt['attempt']): boolean {
  if (info.mode !== 'live' || attempt.startedAt === null || attempt.deadlineAt === null) {
    return false;
  }
  return attempt.deadlineAt - attempt.startedAt < info.timeLimitSec * 1000 - LATE_JOIN_SLACK_MS;
}

function LoadFailed({ message, onRetry }: { message: string; onRetry: () => void }) {
  return (
    <Stage homeLink>
      <MessageCard
        icon={WifiOff}
        tone="danger"
        title={STUDENT_EXAM.loadFailed}
        description={message}
      >
        <Button size="lg" onClick={onRetry} className="w-full sm:w-auto">
          {STUDENT_EXAM.retry}
        </Button>
      </MessageCard>
    </Stage>
  );
}

/**
 * /exam/[code]: finds the session, then the attempt, then shows Start or the exam. A live
 * session without an attempt yet belongs in its waiting room.
 */
export function ExamScreen({ code }: { code: string }) {
  const { state, retry } = useStudentSession(code);
  switch (state.status) {
    case 'loading':
      return <Loading />;
    case 'rejoin':
      return <Rejoin code={code} />;
    case 'error':
      return <LoadFailed message={state.message} onRetry={retry} />;
    case 'ready':
      return (
        <AttemptGate key={state.info.sessionId} code={code} info={state.info} token={state.token} />
      );
  }
}

function AttemptGate({
  code,
  info,
  token,
}: {
  code: string;
  info: StudentSessionInfo;
  token: string;
}) {
  const router = useRouter();
  const { state, retry, start, close, starting, startError } = useAttempt(
    info.sessionId,
    token,
    info.examTitle,
  );
  const isStrict = info.monitoring === 'strict';
  // Leaving the exam leaves full screen, whichever way.
  useEffect(() => (isStrict ? exitFullscreen : undefined), [isStrict]);

  /** Called directly inside the Start click: browsers allow full screen only there. */
  const startExam = async () => {
    const entering = isStrict ? enterFullscreen() : null;
    const hasStarted = await start();
    if (hasStarted || !entering) return;
    await entering;
    exitFullscreen();
  };

  switch (state.status) {
    case 'loading':
      return <Loading />;
    case 'rejoin':
      return <Rejoin code={code} />;
    case 'error':
      return <LoadFailed message={state.message} onRetry={retry} />;
    case 'failed':
      return (
        <Stage homeLink>
          <JoinErrorCard
            failure={state.failure}
            onAction={() =>
              state.failure.code === 'EXAM_NOT_OPEN' ? retry() : router.push('/join')
            }
          />
        </Stage>
      );
    case 'not_started':
      // Live: the teacher's Start makes the attempts.
      if (info.mode === 'live') return <ToLobby code={code} />;
      return (
        <ScheduledStart
          code={code}
          info={info}
          onStart={() => void startExam()}
          onClosed={close}
          starting={starting}
          error={startError}
        />
      );
    case 'ready':
      return (
        <LiveExam info={info} data={state.data} queued={state.queued} code={code} token={token} />
      );
  }
}

/** Sends a live student who has no attempt yet to the waiting room. */
function ToLobby({ code }: { code: string }) {
  const router = useRouter();
  useEffect(() => {
    router.replace(`/exam/${code}/lobby`);
  }, [router, code]);
  return <Loading />;
}

/** One socket for the tab, closed when the exam leaves the page. */
function useStudentSocket(sessionId: string) {
  const [socket, setSocket] = useState<AppSocket | null>(null);
  const [fatal, setFatal] = useState<SocketFatalCode | null>(null);
  useEffect(() => {
    const created = createSocket({ kind: 'student', sessionId }, { onFatal: setFatal });
    // The socket is an external system: keeping it in state is what makes the page use it.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setSocket(created);
    return () => {
      created.close();
      setSocket(null);
    };
  }, [sessionId]);
  return { socket, fatal };
}

/**
 * The Start screen with its socket: the teacher's roster shows the student as waiting, and the
 * page closes when the session ends, by the teacher or at the closing time.
 */
function ScheduledStart({
  code,
  info,
  onClosed,
  ...start
}: {
  code: string;
  info: StudentSessionInfo;
  onStart: () => void;
  onClosed: () => void;
  starting: boolean;
  error: string | null;
}) {
  const { sessionId, closesAt } = info;
  const { socket, fatal } = useStudentSocket(sessionId);
  useClockSync(socket);

  useEffect(() => {
    if (!socket) return;
    const onEnded: ServerToClientEvents['session:ended'] = (payload) => {
      if (payload.sessionId === sessionId) onClosed();
    };
    socket.socket.on(SERVER_EVENTS.SESSION_ENDED, onEnded);
    return () => {
      socket.socket.off(SERVER_EVENTS.SESSION_ENDED, onEnded);
    };
  }, [socket, sessionId, onClosed]);

  // The event may be missed (offline, a restart): the closing time is known anyway.
  useEffect(
    () => (closesAt ? runAtServerTime(Date.parse(closesAt), onClosed) : undefined),
    [closesAt, onClosed],
  );

  if (fatal === 'PARTICIPANT_REPLACED') return <Replaced />;
  if (fatal === 'UNAUTHENTICATED') return <Rejoin code={code} />;
  return (
    <Stage homeLink>
      <StartScreen info={info} {...start} />
    </Stage>
  );
}

/** N/P/F, except while typing in a text box (docs/ARCHITECTURE.md, Web client). */
function isTyping(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (target.isContentEditable || target instanceof HTMLTextAreaElement) return true;
  if (!(target instanceof HTMLInputElement)) return false;
  return !['radio', 'checkbox', 'button', 'submit', 'reset'].includes(target.type);
}

function LiveExam({
  info,
  data,
  queued,
  code,
  token,
}: {
  info: StudentSessionInfo;
  data: StudentAttempt;
  /** Answers this device still kept when the exam loaded, by question id. */
  queued: Record<string, QueuedAnswer>;
  code: string;
  token: string;
}) {
  const { attempt, questions } = data;
  const { socket, fatal } = useStudentSocket(info.sessionId);
  const { connected, restarting, retryNow } = useConnection(socket);
  useClockSync(socket);
  const [current, setCurrent] = useState(0);
  const question = questions[current];
  // The server's deadline: a resume moves it (live: the session's new endsAt).
  const [deadlineAt, setDeadlineAt] = useState(attempt.deadlineAt);
  // Set while the teacher has paused the session: the timer stops and input is blocked.
  const [pausedAt, setPausedAt] = useState<number | null>(data.session.pausedAt);
  const isPaused = pausedAt !== null;
  // Set below, once useSubmit exists; useAnswer reads it only when the server says so.
  const showResultRef = useRef<() => void>(() => {});
  const onFinalized = useCallback(() => showResultRef.current(), []);
  // The submit under way was asked for by the timer, not by the student.
  const isTimeUp = useRef(false);
  // Set below, once the hooks exist: calls the submit off, so the exam goes on.
  const reopenRef = useRef<() => void>(() => {});
  // What the server says about the clock, whichever way it comes. A submit that only the timer
  // asked for is called off when the exam is paused or time is left; the student's own goes on.
  const applyClock = useCallback((nextDeadlineAt: number | null, nextPausedAt: number | null) => {
    if (nextDeadlineAt !== null) setDeadlineAt(nextDeadlineAt);
    setPausedAt(nextPausedAt);
    const hasTimeLeft = nextDeadlineAt !== null && nextDeadlineAt > serverClock.now();
    if (isTimeUp.current && (nextPausedAt !== null || hasTimeLeft)) reopenRef.current();
  }, []);
  // A save refused with SESSION_PAUSED before session:paused arrived: paused from now.
  const onPaused = useCallback(() => {
    setPausedAt((before) => before ?? serverClock.now());
    if (isTimeUp.current) reopenRef.current();
  }, []);
  // After a (re)connect: a pause or resume may have happened while offline.
  const onWatch = useCallback(
    (watched: WatchData) => applyClock(watched.deadlineAt, watched.pausedAt ?? null),
    [applyClock],
  );
  const {
    answers,
    status,
    locked,
    save,
    flush,
    settle,
    freeze,
    unfreeze,
    leave: leaveAnswers,
    sync,
  } = useAnswer({
    attemptId: attempt.id,
    serverAnswers: data.answers,
    queued,
    socket,
    currentQuestionId: question?.id,
    onFinalized,
    restarting,
    deadlineAt,
    paused: isPaused,
    onPaused,
    onWatch,
  });
  const [submitting, setSubmitting] = useState(attempt.status !== 'in_progress');
  /** The result is on its way, or the student carries on elsewhere. */
  const [isOver, setOver] = useState(false);
  const isRunning = !submitting && !isOver && fatal === null;
  const { reportUnsupported, stop: stopMonitoring } = useMonitoring({
    attemptId: attempt.id,
    level: data.monitoring,
    isActive: isRunning && !isPaused,
    isOver: isOver || fatal !== null,
    socket,
    settle,
    onFinalized,
  });
  const fullscreen = useFullscreen(data.monitoring === 'strict');
  /** The page moves on: forgets what still waits here, and leaves full screen. */
  const leave = useCallback(() => {
    setOver(true);
    leaveAnswers();
    stopMonitoring('attempt');
    exitFullscreen();
  }, [leaveAnswers, stopMonitoring]);
  // The attempt as read again before a time-up submit, when the socket can't say it.
  const onClock = useCallback(
    (read: StudentAttempt) => {
      serverClock.sample(read.serverNow);
      if (read.attempt.status !== 'in_progress') showResultRef.current();
      else applyClock(read.attempt.deadlineAt, read.session.pausedAt);
    },
    [applyClock],
  );
  // A submit refused with SESSION_PAUSED. The refusal may be older than a resume that already
  // arrived, so the server is asked again.
  const onSubmitPaused = useCallback(() => {
    setPausedAt((before) => before ?? serverClock.now());
    reopenRef.current();
    sync.recheck();
  }, [sync]);
  const {
    submit,
    cancel,
    showResult,
    error: submitError,
  } = useSubmit({
    code,
    sessionId: info.sessionId,
    token,
    attemptId: attempt.id,
    flush,
    freeze,
    sync,
    onClock,
    onPaused: onSubmitPaused,
    socket,
    leave,
  });
  const [flagged, setFlag] = useFlags(attempt.id);
  const [reviewing, setReviewing] = useState(false);
  useEffect(() => {
    showResultRef.current = () => showResult();
    reopenRef.current = () => {
      isTimeUp.current = false;
      cancel();
      unfreeze();
      setSubmitting(false);
    };
  });
  const isLocked = locked || submitting;
  // Strict: the exam waits behind an overlay until the page is in full screen. The timer runs on.
  const needsFullscreen = fullscreen.isNeeded && isRunning && !isPaused;
  const isBlocked = isPaused || needsFullscreen;
  // From the attempt as loaded: a resume later moves the deadline, not the time this student had.
  const [isLate] = useState(() => joinedLate(info, attempt));

  // After a refresh there is no Start click: the first tap or key unlocks the chime.
  useEffect(() => unlockOnFirstGesture(), []);

  // Already finalized (another tab, or the server's deadline timer): the result page.
  useEffect(() => {
    if (attempt.status !== 'in_progress') showResult();
  }, [attempt.status, showResult]);

  // Every tab of the student hears about a finalize, whoever caused it.
  useEffect(() => {
    if (!socket) return;
    const onSubmitted = (result: AttemptResult) => {
      if (result.attemptId === attempt.id) showResult(result);
    };
    socket.socket.on(SERVER_EVENTS.ATTEMPT_SUBMITTED, onSubmitted);
    return () => {
      socket.socket.off(SERVER_EVENTS.ATTEMPT_SUBMITTED, onSubmitted);
    };
  }, [socket, attempt.id, showResult]);

  // The teacher's Pause, Resume and End (docs/SOCKET-EVENTS.md, session:*).
  useEffect(() => {
    if (!socket) return;
    const mine = (id: string) => id === info.sessionId;
    const onPausedEvent: ServerToClientEvents['session:paused'] = (payload) => {
      if (!mine(payload.sessionId)) return;
      serverClock.sample(payload.serverNow);
      applyClock(null, payload.pausedAt);
      setReviewing(false);
    };
    const onResumed: ServerToClientEvents['session:resumed'] = (payload) => {
      if (!mine(payload.sessionId)) return;
      serverClock.sample(payload.serverNow);
      applyClock(payload.endsAt, null);
    };
    // Ended by the teacher or the live timer, every attempt is already finalized: the done
    // screen loads the score. When a scheduled window closes they are not yet: this page's own
    // timer sends the last answers and submits, or attempt:submitted follows.
    const onEnded: ServerToClientEvents['session:ended'] = (payload) => {
      if (!mine(payload.sessionId)) return;
      serverClock.sample(payload.serverNow);
      if (payload.reason !== 'window_closed') showResult();
    };
    socket.socket.on(SERVER_EVENTS.SESSION_PAUSED, onPausedEvent);
    socket.socket.on(SERVER_EVENTS.SESSION_RESUMED, onResumed);
    socket.socket.on(SERVER_EVENTS.SESSION_ENDED, onEnded);
    return () => {
      socket.socket.off(SERVER_EVENTS.SESSION_PAUSED, onPausedEvent);
      socket.socket.off(SERVER_EVENTS.SESSION_RESUMED, onResumed);
      socket.socket.off(SERVER_EVENTS.SESSION_ENDED, onEnded);
    };
  }, [socket, info.sessionId, applyClock, showResult]);

  const finish = (byTimer: boolean) => {
    isTimeUp.current = byTimer;
    setReviewing(false);
    setSubmitting(true);
    void submit({ isTimeUp: byTimer });
  };

  // Not while paused: the server would ignore it.
  const isUnsupported = fullscreen.isUnavailable && isRunning && !isPaused;
  useEffect(() => {
    if (isUnsupported) reportUnsupported();
  }, [isUnsupported, reportUnsupported]);

  // The keyboard handler reads the latest values without being added again on every change.
  const isKeyless = isLocked || isBlocked || reviewing;
  const keys = useRef({ current, isKeyless, question, flagged });
  useEffect(() => {
    keys.current = { current, isKeyless, question, flagged };
  });
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const now = keys.current;
      if (event.ctrlKey || event.metaKey || event.altKey || event.repeat) return;
      if (now.isKeyless || isTyping(event.target)) return;
      const key = event.key.toLowerCase();
      if (key === 'n' && now.current < questions.length - 1) setCurrent(now.current + 1);
      else if (key === 'p' && now.current > 0) setCurrent(now.current - 1);
      else if (key === 'f' && now.question)
        setFlag(now.question.id, !now.flagged.has(now.question.id));
      else return;
      event.preventDefault();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [questions.length, setFlag]);

  // The student carries on elsewhere: the answers and monitoring events this tab still holds are
  // old by now. Not those of another tab here: that one may be the one that carries on.
  useEffect(() => {
    if (fatal === null) return;
    exitFullscreen();
    if (fatal !== 'PARTICIPANT_REPLACED') return;
    leaveAnswers('own');
    stopMonitoring('own');
  }, [fatal, leaveAnswers, stopMonitoring]);

  if (fatal === 'PARTICIPANT_REPLACED') return <Replaced />;
  if (fatal === 'UNAUTHENTICATED') return <Rejoin code={code} />;

  return (
    <>
      {/* While paused or out of full screen, nothing behind the overlay can be reached. */}
      <div inert={isBlocked}>
        <ExamView
          title={info.examTitle}
          questions={questions}
          current={current}
          answers={answers}
          flagged={flagged}
          isMonitored={data.monitoring !== 'off'}
          locked={isLocked}
          status={<SaveStatus state={status} />}
          timer={
            <>
              <MuteToggle />
              {deadlineAt === null ? (
                <StaticTimerPill seconds={info.timeLimitSec} />
              ) : (
                <TimerPill
                  deadlineAt={deadlineAt}
                  pausedAt={pausedAt}
                  submitting={submitting}
                  onExpire={() => finish(true)}
                />
              )}
            </>
          }
          ribbon={
            submitting && submitError ? (
              <div
                role="alert"
                className="flex flex-wrap items-center justify-center gap-x-3 gap-y-1 bg-danger-soft px-4 py-2 text-[14px] font-semibold text-danger-text"
              >
                <span className="break-words">{submitError}</span>
                <Button size="sm" variant="secondary" onClick={() => finish(isTimeUp.current)}>
                  {STUDENT_EXAM.retry}
                </Button>
              </div>
            ) : submitting ? (
              <p
                role="status"
                className="flex items-center justify-center gap-2 bg-info-soft px-4 py-2 text-[14px] font-semibold text-info-text"
              >
                <LoaderCircle
                  aria-hidden="true"
                  className="size-4 animate-spin motion-reduce:animate-none"
                />
                {STUDENT_EXAM.submitting}
              </p>
            ) : isLate ? (
              <p
                role="status"
                className="flex items-center justify-center gap-2 bg-amber-soft px-4 py-2 text-center text-[14px] font-semibold text-amber-text"
              >
                <Hourglass aria-hidden="true" className="size-4 shrink-0" />
                <span className="min-w-0 break-words">{STUDENT_EXAM.lateJoin}</span>
              </p>
            ) : undefined
          }
          banner={
            <>
              {fullscreen.isUnavailable && !submitting && (
                <div className="mx-auto w-full max-w-[820px] px-4 pt-4 md:px-6">
                  <p
                    role="status"
                    className="flex items-start gap-2.5 rounded-input bg-info-soft px-4 py-3 text-[14px] text-info-text"
                  >
                    <Info aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
                    <span className="min-w-0 break-words">
                      {STUDENT_EXAM.monitoring.unavailable}
                    </span>
                  </p>
                </div>
              )}
              {/* While an overlay shows it is above that instead (below). */}
              {!isBlocked && (
                <ConnectionBanner
                  connected={connected}
                  restarting={restarting}
                  detail={STUDENT_EXAM.connectionLost}
                  onRetry={retryNow}
                  className="mx-auto w-full max-w-[820px] px-4 pt-4 md:px-6"
                />
              )}
            </>
          }
          onNavigate={setCurrent}
          onAnswer={save}
          onFlag={setFlag}
          onReview={() => setReviewing(true)}
        />
      </div>
      {isBlocked && (
        <>
          {isPaused ? (
            <PausedOverlay />
          ) : (
            <FullscreenOverlay
              hasLeft={fullscreen.hasEntered}
              isAsking={fullscreen.isAsking}
              onEnter={() => {
                // Back to the question, not to a review the student left open.
                setReviewing(false);
                fullscreen.enter();
              }}
            />
          )}
          {/* Above the overlay and outside the inert page, so a drop is seen, announced and can
              be retried. No detail: the overlay already says what the timer does. */}
          <ConnectionBanner
            connected={connected}
            restarting={restarting}
            onRetry={retryNow}
            className="fixed inset-x-0 top-0 z-[60] mx-auto max-w-[820px] p-4"
          />
        </>
      )}
      {reviewing && !isBlocked && (
        <SubmitDialog
          open={reviewing}
          onOpenChange={setReviewing}
          questions={questions}
          answers={answers}
          flagged={flagged}
          onJump={(index) => {
            setReviewing(false);
            setCurrent(index);
          }}
          onConfirm={() => finish(false)}
        />
      )}
    </>
  );
}
