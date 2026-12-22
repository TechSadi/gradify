import type { ExamDTO } from '@gradify/shared';
import { formatAgo, formatCount, formatDateTime, formatDay, formatUpcomingDay } from '@/lib/format';
import { EXAMS, type ExamTab } from './messages';

/** How an exam reads on its card and in the dashboard table. */

export function modeOf({ session }: ExamDTO): string {
  return session ? EXAMS.mode[session.mode] : EXAMS.mode.none;
}

/** "38 joined", "Opens Fri", "Not published", "41 attempts". */
export function activityOf({ status, session }: ExamDTO, now: Date): string {
  if (status === 'draft') return EXAMS.notPublished;
  if (status === 'live') return EXAMS.joined(session?.joinedCount ?? 0);
  if (status === 'scheduled' && session?.opensAt) {
    return EXAMS.opens(formatUpcomingDay(session.opensAt, now));
  }
  return formatCount(session?.attemptCount ?? 0, 'attempt');
}

/** When it runs or ran. Otherwise, when it was last edited. */
export function dateOf({ status, session, updatedAt }: ExamDTO, now: Date): string {
  if (status === 'live' && session) {
    const since = session.startedAt ?? session.opensAt;
    return since ? formatDateTime(since, now) : EXAMS.notStarted;
  }
  if (status === 'scheduled' && session?.opensAt) return formatDateTime(session.opensAt, now);
  if (status === 'closed' && session) {
    const end = session.endedAt ?? session.closesAt ?? session.startedAt;
    if (end) return formatDay(end, now);
  }
  return EXAMS.edited(formatAgo(updatedAt, now));
}

export const builderPath = (id: string) => `/exams/${id}/edit`;
/** Step 1 of an import, the upload. */
export const importPath = (id: string) => `/exams/${id}/import`;
/** An import after the upload: processing, then review. */
export const importJobPath = (id: string, jobId: string) => `${importPath(id)}/${jobId}`;

/** The one thing to do next. */
export function actionOf({ id, status, session }: ExamDTO): { label: string; href: string } {
  if (status === 'scheduled') return { label: EXAMS.action.schedule, href: `/exams/${id}/publish` };
  if (status === 'live' && session) {
    return { label: EXAMS.action.live, href: `/sessions/${session.id}/live` };
  }
  if (status === 'closed' && session) {
    return { label: EXAMS.action.results, href: `/sessions/${session.id}/results` };
  }
  // A draft, or a closed exam whose old session was cleaned up.
  return { label: EXAMS.action.edit, href: builderPath(id) };
}

/** Lower case without accents, so "economie" finds "Économie". */
const fold = (text: string) =>
  text
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase();

/** The exams of a tab whose title or course has every word of `search`, in the same order. */
export function filterExams(exams: readonly ExamDTO[], tab: ExamTab, search = ''): ExamDTO[] {
  const words = fold(search).split(/\s+/).filter(Boolean);
  return exams.filter((exam) => {
    if (tab !== 'all' && exam.status !== tab) return false;
    const text = fold(`${exam.title} ${exam.course ?? ''}`);
    return words.every((word) => text.includes(word));
  });
}
