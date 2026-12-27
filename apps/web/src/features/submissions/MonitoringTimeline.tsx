import type { ParticipantDetails } from '@gradify/shared';
import { Flag } from 'lucide-react';
import { cn } from '@/lib/utils';
import { formatEntryWhen, groupTimeline, isFlagType, type TimelineEntry as Entry } from './format';
import { SUBMISSIONS } from './messages';

const { details: COPY, events: LABELS } = SUBMISSIONS;

/** Amber with a Flag icon for a flag; neutral, without one, for anything else. */
function TimelineEntry({ entry }: { entry: Entry }) {
  const isFlag = isFlagType(entry.type);
  const label = LABELS[entry.type];
  return (
    <li
      className={cn(
        'flex justify-between gap-2.5 rounded-[10px] px-3 py-2.5 text-[13px]',
        isFlag ? 'bg-amber-soft' : 'bg-surface',
      )}
    >
      <span
        className={cn(
          'flex min-w-0 gap-1.5 font-semibold',
          isFlag ? 'text-amber-text' : 'text-foreground-sub',
        )}
      >
        {isFlag && (
          <Flag role="img" aria-label={COPY.flag} className="mt-[3px] size-3.5 shrink-0" />
        )}
        <span className="min-w-0">
          {entry.count > 1 ? COPY.repeated(label, entry.count) : label}
        </span>
      </span>
      {/* Muted text on surface is only 4.3:1, hence foreground-sub (DESIGN-NOTES 6). */}
      <span className="shrink-0 whitespace-nowrap text-foreground-sub tabular-nums">
        {formatEntryWhen(entry)}
      </span>
    </li>
  );
}

/**
 * A student's monitoring in the details pop-up (DESIGN-NOTES 4.8): every event recorded, oldest
 * first. The heading counts the flags only.
 */
export function MonitoringTimeline({
  monitoring,
  flagCount,
  events,
}: Pick<ParticipantDetails, 'monitoring' | 'flagCount' | 'events'>) {
  const hasEvents = events.length > 0;
  const isIncomplete = events.filter(({ type }) => isFlagType(type)).length < flagCount;

  return (
    <section className="border-t pt-3.5">
      <h3
        className={cn(
          'flex items-center gap-2 text-body font-bold',
          flagCount > 0 ? 'text-amber-text' : 'text-foreground',
        )}
      >
        <Flag aria-hidden="true" className="size-4" />
        {COPY.flagsTitle(flagCount)}
      </h3>
      {hasEvents && (
        <ol className="mt-3 flex flex-col gap-2">
          {groupTimeline(events).map((entry) => (
            <TimelineEntry key={entry.key} entry={entry} />
          ))}
        </ol>
      )}
      {isIncomplete && <p className="mt-2.5 text-[13px] text-foreground-sub">{COPY.incomplete}</p>}
      {hasEvents || isIncomplete ? (
        <p className="mt-2.5 text-meta leading-normal text-muted-foreground">{COPY.flagNote}</p>
      ) : monitoring === 'off' ? (
        <p className="mt-2.5 text-[13px] text-muted-foreground">{COPY.monitoringOff}</p>
      ) : (
        <p className="mt-2.5 text-[13px] text-success-text">{COPY.clean}</p>
      )}
    </section>
  );
}
