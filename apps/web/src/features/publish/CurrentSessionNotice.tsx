import { type ExamDTO, formatJoinCode } from '@gradify/shared';
import { Info } from 'lucide-react';
import { formatDateTime } from '@/lib/format';
import { PUBLISH } from './messages';

/** The exam already has a session: publishing again doesn't change it. */
export function CurrentSessionNotice({ status, session }: Pick<ExamDTO, 'status' | 'session'>) {
  if (!session || (status !== 'live' && status !== 'scheduled')) return null;
  const { current } = PUBLISH;
  const what =
    status === 'scheduled' && session.opensAt
      ? current.scheduled(formatDateTime(session.opensAt, new Date()))
      : current.live;
  return (
    <div role="note" className="flex gap-2.5 rounded-card bg-info-soft px-4 py-3.5 text-body">
      <Info aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-info-text" />
      <p className="min-w-0">
        <strong className="font-semibold">
          {what} · {current.code(formatJoinCode(session.joinCode))}
        </strong>
        <br />
        <span className="text-foreground-sub">{current.again}</span>
      </p>
    </div>
  );
}
