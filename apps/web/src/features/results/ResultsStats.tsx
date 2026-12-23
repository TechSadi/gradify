import type { SessionResults } from '@gradify/shared';
import { StatCard } from '@/components/common/StatCard';
import { cn } from '@/lib/utils';
import { formatDuration, formatPercent } from './format';
import { RESULTS } from './messages';

const { stats: LABELS } = RESULTS;
const formatNumber = (value: number) => value.toLocaleString('en');

/** Submitted, Average, Median, Highest, Average time: above every tab. */
export function ResultsStats({ summary }: { summary: SessionResults['summary'] }) {
  const cards = [
    {
      label: LABELS.submitted,
      value: `${formatNumber(summary.submitted)} / ${formatNumber(summary.participants)}`,
    },
    { label: LABELS.average, value: formatPercent(summary.averagePercent) },
    { label: LABELS.median, value: formatPercent(summary.medianPercent) },
    { label: LABELS.highest, value: formatPercent(summary.highestPercent) },
    { label: LABELS.averageTime, value: formatDuration(summary.averageDurationSec) },
  ];
  return (
    <div className="grid grid-cols-2 gap-3 md:grid-cols-[repeat(auto-fit,minmax(160px,1fr))]">
      {cards.map(({ label, value }, i) => (
        <div
          key={label}
          // Five cards in two columns: the last takes the whole row, so there is no hole.
          className={cn(i === cards.length - 1 && 'col-span-2 md:col-span-1')}
        >
          <StatCard label={label} value={value} size="compact" />
        </div>
      ))}
    </div>
  );
}
