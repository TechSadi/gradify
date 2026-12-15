import { PLANS } from '@gradify/shared';
import { UsageMeter } from '@/components/common/UsageMeter';
import { Badge } from '@/components/ui/badge';
import { nextMonthStart } from './dates';
import { SETTINGS } from './messages';

const MB = 1024 * 1024;
const formatMb = (bytes: number) => `${Math.round(bytes / MB)} MB`;

const plan = PLANS.free;

/**
 * Plan and usage. Static until phase 6 reads the real usage: nothing can be published yet, so
 * every meter is at zero.
 */
export function PlanTab() {
  const { plan: copy } = SETTINGS;
  return (
    <section
      aria-label={SETTINGS.tabs[1].label}
      className="flex flex-col gap-5 rounded-card border bg-card p-5 md:p-6"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="flex items-center gap-2.5">
            <h2 className="text-[18px] font-extrabold">{copy.name}</h2>
            <Badge variant="success">{copy.active}</Badge>
          </div>
          <p className="mt-1 text-[13px] text-muted-foreground">
            {copy.resetsOn(nextMonthStart(new Date()))}
          </p>
        </div>
        <span className="inline-flex h-[38px] items-center rounded-full border bg-card px-3.5 text-[13px] font-semibold">
          {copy.pro}
        </span>
      </div>
      <div className="grid gap-x-8 gap-y-[22px] md:grid-cols-2">
        <UsageMeter label={copy.published} used={0} limit={plan.examsPublishedPerMonth} />
        <UsageMeter label={copy.attempts} used={0} limit={plan.attemptsPerMonth} isHighlighted />
        <UsageMeter label={copy.ocr} used={0} limit={plan.ocrPagesPerMonth} />
        <UsageMeter label={copy.storage} used={0} limit={plan.storageBytes} format={formatMb} />
      </div>
      <div className="grid gap-3 text-[13px] text-foreground-sub md:grid-cols-2">
        <Limit parts={copy.perSession(String(plan.studentsPerSession))} />
        <Limit parts={copy.fileSize(formatMb(plan.uploadMaxBytes))} />
      </div>
    </section>
  );
}

/** "Up to **150 students** per session". */
function Limit({ parts: [before, strong, after] }: { parts: readonly [string, string, string] }) {
  return (
    <p className="rounded-input bg-surface px-3.5 py-3">
      {before}
      <strong className="font-bold text-foreground">{strong}</strong>
      {after}
    </p>
  );
}
