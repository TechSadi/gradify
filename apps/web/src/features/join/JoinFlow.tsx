'use client';

import {
  formatJoinCode,
  joinCodeSchema,
  type StudentSessionInfo,
  studentNameSchema,
} from '@gradify/shared';
import { zodResolver } from '@hookform/resolvers/zod';
import { GraduationCap, LoaderCircle, Shield } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { type ChangeEvent, type FormEvent, useEffect, useRef, useState } from 'react';
import { useForm } from 'react-hook-form';
import { z } from 'zod';
import { Button } from '@/components/ui/button';
import { useMounted } from '@/hooks/useMounted';
import { ApiError } from '@/lib/api';
import { FormAlert } from '../auth/FormAlert';
import { messageOf, setFieldErrors } from '../auth/formErrors';
import { fieldAria } from '../auth/TextField';
import {
  JOIN_ERROR_CODES,
  JoinErrorCard,
  type JoinErrorCode,
  type JoinFailure,
} from './JoinErrorCard';
import { JOIN } from './messages';
import { JoinCard, StepDots } from './JoinCard';
import { joinSession, lookupSession, saveJoinedName, saveSessionInfo } from './studentApi';

const CODE_ID = 'jcode';
const NAME_ID = 'jname';

const nameFormSchema = z.object({ name: studentNameSchema });
type NameValues = z.input<typeof nameFormSchema>;
type NameInput = z.output<typeof nameFormSchema>;

const isJoinErrorCode = (code: string): code is JoinErrorCode =>
  (JOIN_ERROR_CODES as readonly string[]).includes(code);

const detail = (details: unknown, key: string): unknown =>
  details && typeof details === 'object' ? (details as Record<string, unknown>)[key] : undefined;
const stringOr = (value: unknown, fallback: string | null) =>
  typeof value === 'string' ? value : fallback;

/** A failure that replaces the card, or null for one shown in the card. */
function joinFailureOf(error: unknown, info: StudentSessionInfo | null): JoinFailure | null {
  if (!(error instanceof ApiError) || !isJoinErrorCode(error.code)) return null;
  const maxStudents = detail(error.details, 'maxStudents');
  return {
    code: error.code,
    examTitle: stringOr(detail(error.details, 'examTitle'), info?.examTitle ?? null),
    opensAt: stringOr(detail(error.details, 'opensAt'), info?.opensAt ?? null),
    maxStudents: typeof maxStudents === 'number' ? maxStudents : null,
  };
}

/** The API's message, and when to try again if it said. */
function alertOf(error: unknown): string {
  const message = messageOf(error);
  if (error instanceof ApiError && error.code === 'RATE_LIMITED' && error.retryAfterSec) {
    return `${message} ${JOIN.retryIn(error.retryAfterSec)}`;
  }
  return message;
}

/** "Exam code, e.g. 482 913": digits and spaces only, nothing cut. */
const cleanCode = (value: string) => value.replace(/[^\d ]/g, '');

interface JoinFlowProps {
  /** From /j/[code]: filled in and looked up straight away. */
  initialCode?: string;
}

/** Student join: code, then name ("Exam found"), then the lobby (DESIGN-NOTES 2.1 row 2). */
export function JoinFlow({ initialCode }: JoinFlowProps) {
  const router = useRouter();
  const mounted = useMounted();
  const [step, setStep] = useState<'code' | 'name'>('code');
  const [code, setCode] = useState(() =>
    initialCode
      ? cleanCode(initialCode.length === 6 ? formatJoinCode(initialCode) : initialCode)
      : '',
  );
  const [codeError, setCodeError] = useState<string | null>(null);
  const [info, setInfo] = useState<StudentSessionInfo | null>(null);
  const [failure, setFailure] = useState<JoinFailure | null>(null);
  const [alert, setAlert] = useState<string | null>(null);
  // A valid code in the link is looked up as soon as the page is there.
  const linkCode = initialCode ? joinCodeSchema.safeParse(initialCode) : null;
  const [looking, setLooking] = useState(linkCode?.success === true);

  const codeInput = useRef<HTMLInputElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);

  // A code typed on a slow phone before hydration lives only in the DOM. Keep it, or React
  // would put back the empty server value.
  useEffect(() => {
    const typed = codeInput.current?.value;
    if (typed) setCode((current) => current || cleanCode(typed));
  }, []);
  // Focus follows the student to each new step, but not on the first render.
  const moved = useRef(false);
  useEffect(() => {
    if (failure) return;
    if (moved.current) heading.current?.focus();
  }, [step, failure]);

  const {
    register,
    handleSubmit,
    setError,
    reset,
    formState: { errors, isSubmitting },
  } = useForm<NameValues, unknown, NameInput>({
    resolver: zodResolver(nameFormSchema),
    defaultValues: { name: '' },
  });

  const showFound = (found: StudentSessionInfo) => {
    moved.current = true;
    setInfo(found);
    setStep('name');
  };

  const showLookupError = (error: unknown) => {
    moved.current = true;
    const replaced = joinFailureOf(error, null);
    if (replaced) {
      setFailure(replaced);
      return;
    }
    const codeMessage =
      error instanceof ApiError && error.code === 'VALIDATION_ERROR'
        ? stringOr(detail((error.details as unknown[] | undefined)?.[0], 'message'), null)
        : null;
    if (codeMessage) {
      setCodeError(codeMessage);
      codeInput.current?.focus();
    } else {
      setAlert(alertOf(error));
    }
  };

  /** Looks the code up. State changes only once the API has answered. */
  const fetchLookup = (digits: string) =>
    lookupSession({ code: digits })
      .then(showFound, showLookupError)
      .finally(() => setLooking(false));

  const lookup = (digits: string) => {
    setLooking(true);
    setAlert(null);
    setCodeError(null);
    void fetchLookup(digits);
  };

  // /j/482913 jumps to the name step. Once, even when React runs effects twice in development.
  const autoLookedUp = useRef(false);
  // Latest fetchLookup for the effect below. (useEffectEvent is missing from Next's bundled React.)
  const latestFetchLookup = useRef(fetchLookup);
  useEffect(() => {
    latestFetchLookup.current = fetchLookup;
  });
  useEffect(() => {
    if (autoLookedUp.current || !initialCode) return;
    autoLookedUp.current = true;
    const parsed = joinCodeSchema.safeParse(initialCode);
    if (parsed.success) void latestFetchLookup.current(parsed.data);
  }, [initialCode]);

  const onCodeSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    // Read the field, not the state: a code typed before hydration never reached the state.
    const typed = new FormData(event.currentTarget).get('code');
    const parsed = joinCodeSchema.safeParse(typeof typed === 'string' ? typed : code);
    if (!parsed.success) {
      setCodeError(parsed.error.issues[0]?.message ?? null);
      codeInput.current?.focus();
      return;
    }
    lookup(parsed.data);
  };

  const onNameSubmit = async ({ name }: NameInput) => {
    if (!info) return;
    setAlert(null);
    try {
      const joined = await joinSession({ code: info.joinCode, name });
      saveJoinedName(info.joinCode, joined.participant.name);
      saveSessionInfo(info.joinCode, joined.session);
      // Only a live session has a waiting room; a scheduled one opens the exam (step 2.7).
      router.push(
        joined.session.mode === 'live' ? `/exam/${info.joinCode}/lobby` : `/exam/${info.joinCode}`,
      );
    } catch (error) {
      if (error instanceof ApiError && error.code === 'NAME_TAKEN') {
        setError('name', { type: 'server', message: error.message }, { shouldFocus: true });
        return;
      }
      if (setFieldErrors(error, ['name'], setError)) return;
      const replaced = joinFailureOf(error, info);
      if (replaced) {
        setFailure(replaced);
        return;
      }
      setAlert(alertOf(error));
    }
  };

  const backToCode = (keepCode: boolean) => {
    moved.current = true;
    setFailure(null);
    setInfo(null);
    setAlert(null);
    setCodeError(null);
    reset({ name: '' });
    if (!keepCode) setCode('');
    setStep('code');
  };

  if (failure) {
    const onAction = () => {
      if (failure.code === 'SESSION_FULL') {
        const parsed = joinCodeSchema.safeParse(code);
        setFailure(null);
        setStep('code');
        if (parsed.success) lookup(parsed.data);
        return;
      }
      backToCode(failure.code === 'EXAM_NOT_OPEN');
    };
    return <JoinErrorCard failure={failure} onAction={onAction} />;
  }

  if (step === 'name' && info) {
    const minutes = Math.ceil(info.timeLimitSec / 60);
    return (
      <JoinCard>
        <StepDots step={2} />
        <div className="text-center">
          <p className="text-[13px] font-bold tracking-[0.06em] text-sky-text">{JOIN.name.found}</p>
          <h1
            ref={heading}
            tabIndex={-1}
            className="mt-1.5 text-[22px] leading-tight font-extrabold tracking-[-0.02em] break-words outline-none md:text-[24px]"
          >
            {info.examTitle}
          </h1>
          <p className="mt-1.5 mb-[26px] text-[15px] break-words text-foreground-sub">
            {JOIN.name.meta(info.teacherName, info.questionCount, minutes)}
          </p>
        </div>
        <form noValidate onSubmit={handleSubmit(onNameSubmit)} className="flex flex-col">
          {alert && (
            <div className="mb-4">
              <FormAlert>{alert}</FormAlert>
            </div>
          )}
          <label htmlFor={NAME_ID} className="mb-2 block text-[14px] font-semibold">
            {JOIN.name.label}
          </label>
          <input
            id={NAME_ID}
            type="text"
            autoComplete="name"
            autoCapitalize="words"
            spellCheck={false}
            placeholder={JOIN.name.placeholder}
            className="h-14 w-full min-w-0 rounded-[14px] border-[1.5px] border-input-border bg-input px-[18px] text-[17px] font-medium text-foreground placeholder:text-muted-foreground aria-invalid:border-danger"
            {...fieldAria(NAME_ID, errors.name?.message)}
            {...register('name')}
          />
          {errors.name?.message && (
            <p id={`${NAME_ID}-error`} className="mt-1.5 text-[13px] text-danger-text">
              {errors.name.message}
            </p>
          )}
          <div className="mt-[22px] flex justify-between gap-3">
            <Button
              type="button"
              variant="secondary"
              onClick={() => backToCode(true)}
              className="h-[52px] border-[1.5px] border-input-border bg-transparent px-[22px] text-[15px] md:h-[52px]"
            >
              {JOIN.name.back}
            </Button>
            <Button
              type="submit"
              disabled={isSubmitting || !mounted}
              aria-busy={isSubmitting}
              className="h-[52px] min-w-0 px-[30px] text-[15px] font-bold md:h-[52px]"
            >
              {isSubmitting && <LoaderCircle aria-hidden="true" className="animate-spin" />}
              {JOIN.name.join}
            </Button>
          </div>
        </form>
      </JoinCard>
    );
  }

  return (
    <JoinCard>
      <StepDots step={1} />
      <div className="text-center">
        <h1
          ref={heading}
          tabIndex={-1}
          className="inline-flex items-center gap-2.5 text-[22px] font-bold outline-none"
        >
          <GraduationCap aria-hidden="true" className="size-6 text-sky" strokeWidth={1.8} />
          {JOIN.code.title}
        </h1>
        <p className="mt-2 mb-[26px] text-[15px] text-foreground-sub">{JOIN.code.intro}</p>
      </div>
      <form noValidate action="/join" onSubmit={onCodeSubmit}>
        {alert && (
          <div className="mb-4">
            <FormAlert>{alert}</FormAlert>
          </div>
        )}
        <label htmlFor={CODE_ID} className="sr-only">
          {JOIN.code.label}
        </label>
        <div className="flex">
          <input
            ref={codeInput}
            id={CODE_ID}
            name="code"
            type="text"
            inputMode="numeric"
            autoComplete="off"
            placeholder={JOIN.code.placeholder}
            value={code}
            onChange={(event: ChangeEvent<HTMLInputElement>) => {
              setCode(cleanCode(event.target.value));
              setCodeError(null);
            }}
            className="h-[60px] min-w-0 flex-1 rounded-l-full border-[1.5px] border-r-0 border-sky-soft-border bg-input px-4 text-[18px] font-semibold tracking-[0.06em] text-foreground placeholder:text-[15px] placeholder:tracking-normal placeholder:text-muted-foreground aria-invalid:border-danger md:px-6 md:text-[20px] md:placeholder:text-[17px] dark:border-input-border"
            {...fieldAria(CODE_ID, codeError)}
          />
          <button
            type="submit"
            disabled={looking || !mounted}
            aria-busy={looking}
            className="flex h-[60px] shrink-0 items-center gap-2 rounded-r-full bg-primary px-5 text-[16px] font-bold text-primary-foreground transition-colors duration-150 hover:bg-primary/90 disabled:opacity-50 md:px-[30px]"
          >
            {looking && <LoaderCircle aria-hidden="true" className="size-4 animate-spin" />}
            {JOIN.code.next}
          </button>
        </div>
        {codeError && (
          <p id={`${CODE_ID}-error`} className="mt-1.5 text-[13px] text-danger-text">
            {codeError}
          </p>
        )}
        <p role="status" className="sr-only">
          {looking ? JOIN.code.checking : ''}
        </p>
      </form>
      <p className="mt-[18px] flex items-start gap-2 text-[13px] text-muted-foreground">
        <Shield aria-hidden="true" className="mt-0.5 size-[15px] shrink-0" />
        {JOIN.code.note}
      </p>
    </JoinCard>
  );
}
