'use client';

import { useId, useState } from 'react';
import { cn } from '@/lib/utils';
import { binRange } from './format';
import { RESULTS } from './messages';

const { distribution: COPY } = RESULTS;

/**
 * Submitted attempts per score bin, as plain CSS bars (DESIGN-NOTES 6, Charts). Each bar is a
 * button with its numbers as a label; hovering or focusing one shows them above the chart. A
 * hidden table carries the same numbers for screen readers (DESIGN-NOTES 11).
 */
export function ScoreDistribution({ distribution }: { distribution: readonly number[] }) {
  const titleId = useId();
  const [active, setActive] = useState<number | null>(null);
  const max = Math.max(...distribution, 0);
  const activeCount = active === null ? undefined : distribution[active];

  return (
    <section
      aria-labelledby={titleId}
      className="min-w-0 flex-[3_1_520px] rounded-card border bg-card p-5"
    >
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <h2 id={titleId} className="text-[15px] font-bold">
          {COPY.title}
        </h2>
        <span className="text-[13px] text-foreground-sub">
          {active === null || activeCount === undefined
            ? COPY.hint
            : COPY.hover(activeCount, binRange(active))}
        </span>
      </div>

      <div
        className="mt-[18px] flex h-[200px] items-end gap-0.5 border-b"
        onMouseLeave={() => setActive(null)}
      >
        {distribution.map((count, i) => (
          <button
            key={binRange(i)}
            type="button"
            aria-label={COPY.bar(count, binRange(i))}
            onMouseEnter={() => setActive(i)}
            onFocus={() => setActive(i)}
            onBlur={() => setActive(null)}
            className="group flex h-full min-w-0 flex-1 cursor-default items-end px-[3px] focus-visible:-outline-offset-2"
          >
            <span
              data-bar
              aria-hidden="true"
              style={{ height: `${max === 0 ? 0 : Math.round((count / max) * 100)}%` }}
              className={cn(
                'block w-full rounded-t-[4px] transition-colors duration-150 group-hover:bg-sky-text group-focus-visible:bg-sky-text',
                active === i ? 'bg-sky-text' : 'bg-sky',
              )}
            />
          </button>
        ))}
      </div>

      <div aria-hidden="true" className="mt-1.5 flex gap-0.5">
        {distribution.map((_, i) => (
          <span
            key={binRange(i)}
            data-bin-label={binRange(i)}
            className="min-w-0 flex-1 text-center text-[11px] text-muted-foreground"
          >
            {/* Phones have room for the start of each bin only; the caption says it is a score. */}
            <span className="sm:hidden">{i * 10}</span>
            <span className="hidden sm:inline">{binRange(i)}</span>
          </span>
        ))}
      </div>
      <p className="mt-2 text-center text-[12px] text-muted-foreground">{COPY.caption}</p>

      <table className="sr-only">
        <caption>{COPY.title}</caption>
        <thead>
          <tr>
            <th scope="col">{COPY.tableScore}</th>
            <th scope="col">{COPY.tableCount}</th>
          </tr>
        </thead>
        <tbody>
          {distribution.map((count, i) => (
            <tr key={binRange(i)}>
              <td>{binRange(i)}</td>
              <td>{count}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}
