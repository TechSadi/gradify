// @vitest-environment jsdom
import { render, screen } from '@testing-library/react';
import { FileText } from 'lucide-react';
import { describe, expect, it } from 'vitest';
import { expectAccessible } from '@/test/axe';
import { EmptyState } from './EmptyState';
import { StatCard } from './StatCard';
import { StatusPill } from './StatusPill';
import { UsageMeter } from './UsageMeter';

describe('StatusPill', () => {
  it.each([
    ['draft', 'Draft', 'bg-neutral-soft'],
    ['scheduled', 'Scheduled', 'bg-info-soft'],
    ['live', 'Live', 'bg-success-soft'],
    ['closed', 'Closed', 'bg-amber-soft'],
  ] as const)('%s has a label as well as a colour', (status, label, colour) => {
    render(<StatusPill status={status} />);
    expect(screen.getByText(label).className).toContain(colour);
  });
});

describe('StatCard', () => {
  it('shows the trend in green only when it is good news', () => {
    render(
      <>
        <StatCard label="Average score" value="71%" trend="+4 pts" isPositive />
        <StatCard label="Attempts this month" value="412" trend="of 1,000" />
      </>,
    );
    expect(screen.getByText('71%')).toBeDefined();
    expect(screen.getByText('+4 pts').className).toContain('text-success-text');
    expect(screen.getByText('of 1,000').className).toContain('text-muted-foreground');
  });

  it('has a compact size for rows of many cards', () => {
    render(
      <>
        <StatCard label="Average" value="71%" size="compact" />
        <StatCard label="Exams" value="12" />
      </>,
    );
    expect(screen.getByText('71%').className).toContain('text-[26px]');
    expect(screen.getByText('12').className).toContain('text-[32px]');
  });
});

describe('EmptyState', () => {
  it('has a title, a text and room for one action', async () => {
    const { container } = render(
      <EmptyState icon={FileText} title="No exams yet" description="Create your first one.">
        <button type="button">New exam</button>
      </EmptyState>,
    );
    expect(screen.getByRole('heading', { level: 2, name: 'No exams yet' })).toBeDefined();
    expect(screen.getByText('Create your first one.')).toBeDefined();
    expect(screen.getByRole('button', { name: 'New exam' })).toBeDefined();
    await expectAccessible(container);
  });
});

describe('UsageMeter', () => {
  const meter = () => screen.getByRole('meter');

  it('reads out the value, the limit and the unit', async () => {
    const { container } = render(
      <UsageMeter
        label="Storage for uploads"
        used={46}
        limit={500}
        format={(value) => `${value} MB`}
      />,
    );
    expect(meter().getAttribute('aria-label')).toBe('Storage for uploads');
    expect(meter().getAttribute('aria-valuenow')).toBe('46');
    expect(meter().getAttribute('aria-valuemax')).toBe('500');
    expect(meter().getAttribute('aria-valuetext')).toBe('46 MB of 500 MB');
    expect(container.textContent).toContain('46 MB of 500 MB');
    await expectAccessible(container);
  });

  it('never draws past the end', () => {
    render(<UsageMeter label="Student attempts" used={1_200} limit={1_000} />);
    expect(meter().getAttribute('aria-valuenow')).toBe('1000');
    expect(meter().getAttribute('aria-valuetext')).toBe('1,200 of 1,000');
    expect((meter().firstElementChild as HTMLElement).style.width).toBe('100%');
  });

  it('shows the share in the compact version', () => {
    render(
      <UsageMeter
        variant="compact"
        label="Free plan"
        used={412}
        limit={1_000}
        unit="attempts this month"
      />,
    );
    expect(screen.getByText('41%')).toBeDefined();
    expect(screen.getByText('412 of 1,000 attempts this month')).toBeDefined();
  });
});
