'use client';

import { type DashboardStatsDTO, PLANS } from '@gradify/shared';
import type { ComponentProps } from 'react';
import { StatCard } from '@/components/common/StatCard';
import { Button } from '@/components/ui/button';
import { SHOW_PLANS } from '@/lib/features';
import { formatCount } from '@/lib/format';
import { cn } from '@/lib/utils';
import { useDashboardStats } from './api';
import { DASHBOARD } from './messages';

const formatNumber = (value: number) => value.toLocaleString('en');

/**
 * The cards at the top of the dashboard: three, or four with the plan's attempts (SHOW_PLANS).
 * Three leave no hole on phones: the last one takes the whole second row.
 */
export function StatCards() {
  const stats = useDashboardStats();
  const cards = cardsOf(stats.data).filter(
    ({ label }) => SHOW_PLANS || label !== DASHBOARD.stats.attempts,
  );
  return (
    <div aria-busy={stats.isPending}>
      {stats.isPending && (
        <p role="status" className="sr-only">
          {DASHBOARD.statsLoading}
        </p>
      )}
      <ul
        aria-label={DASHBOARD.statsLabel}
        className={cn('grid grid-cols-2 gap-3.5', SHOW_PLANS ? 'lg:grid-cols-4' : 'lg:grid-cols-3')}
      >
        {cards.map((card, index) => (
          <li
            key={card.label}
            className={cn(!SHOW_PLANS && index === cards.length - 1 && 'max-lg:col-span-2')}
          >
            <StatCard {...card} isLoading={stats.isPending} />
          </li>
        ))}
      </ul>
      {stats.isError && !stats.data && (
        <div
          role="alert"
          className="mt-2 flex flex-wrap items-center gap-x-3 text-body text-foreground-sub"
        >
          {DASHBOARD.statsFailed}
          <Button variant="ghost" size="sm" onClick={() => void stats.refetch()}>
            {DASHBOARD.tryAgain}
          </Button>
        </div>
      )}
    </div>
  );
}

function cardsOf(stats: DashboardStatsDTO | undefined): ComponentProps<typeof StatCard>[] {
  const { none, stats: label } = DASHBOARD;
  const limit = { trend: `of ${formatNumber(PLANS.free.attemptsPerMonth)}` };
  if (!stats) {
    return [
      { label: label.published, value: none },
      { label: label.activeNow, value: none },
      { label: label.attempts, value: none, ...limit },
      { label: label.averageScore, value: none },
    ];
  }
  const { publishedThisWeek, liveSessions, averageScore, averageScoreChange } = stats;
  return [
    {
      label: label.published,
      value: formatNumber(stats.publishedExams),
      ...(publishedThisWeek > 0 && { trend: `+${publishedThisWeek} this week`, isPositive: true }),
    },
    {
      label: label.activeNow,
      value: formatNumber(stats.activeStudents),
      ...(liveSessions > 0 && { trend: formatCount(liveSessions, 'live session') }),
    },
    { label: label.attempts, value: formatNumber(stats.attemptsThisMonth), ...limit },
    {
      label: label.averageScore,
      value: averageScore === null ? none : `${averageScore}%`,
      ...(averageScoreChange && {
        trend: `${averageScoreChange > 0 ? '+' : '−'}${formatCount(Math.abs(averageScoreChange), 'pt')}`,
        isPositive: averageScoreChange > 0,
      }),
    },
  ];
}
