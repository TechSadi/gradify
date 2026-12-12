import { cn } from '@/lib/utils';
import { messages } from './messages';

const { glimpse } = messages;

// The mockup's colours. Only a picture, so they are not the app's status colours.
const EXAMS = [
  { ...glimpse.live, pill: 'bg-sky-soft text-sky-text' },
  { ...glimpse.scheduled, pill: 'bg-amber-soft text-amber-text' },
  { ...glimpse.draft, pill: 'bg-neutral-soft text-foreground-sub' },
];

/** A small picture of the dashboard, drawn in HTML. It says nothing the text doesn't. */
export function DashboardGlimpse() {
  return (
    <div
      aria-hidden="true"
      className="w-full max-w-[420px] overflow-hidden rounded-[14px] border bg-card shadow-popover select-none"
    >
      <div className="flex items-center gap-[5px] border-b px-2.5 py-2">
        <Dot />
        <Dot />
        <Dot />
        <span className="ml-2 h-3 flex-1 rounded-full bg-background dark:bg-band" />
      </div>
      <div className="flex">
        <div className="flex w-10 shrink-0 flex-col items-center gap-3 bg-navbar py-3">
          <span className="size-[18px] rounded-[6px] bg-sky" />
          <span className="h-[3px] w-4 rounded-full bg-primary-foreground/60" />
          <span className="h-[3px] w-4 rounded-full bg-primary-foreground/30" />
          <span className="h-[3px] w-4 rounded-full bg-primary-foreground/30" />
        </div>
        <div className="flex min-w-0 flex-1 flex-col gap-2 bg-background p-3 dark:bg-band">
          <div className="flex items-center justify-between">
            <span className="text-[13px] font-extrabold">{glimpse.title}</span>
            <span className="rounded-full bg-primary px-2.5 py-[5px] text-[10px] font-bold text-primary-foreground">
              {glimpse.action}
            </span>
          </div>
          {EXAMS.map(({ title, status, pill }) => (
            <div
              key={title}
              className="flex items-center gap-2.5 rounded-[10px] border bg-card px-2.5 py-[9px]"
            >
              <span className="size-[22px] shrink-0 rounded-[7px] bg-amber-soft" />
              <div className="flex min-w-0 flex-1 flex-col gap-[5px]">
                <span className="text-[11px] leading-none font-bold">{title}</span>
                <span className="h-[5px] w-[55%] rounded-full bg-border" />
              </div>
              <span className={cn('rounded-full px-2 py-[3px] text-[10px] font-bold', pill)}>
                {status}
              </span>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

function Dot() {
  return <span className="size-[7px] rounded-full bg-input-border" />;
}
