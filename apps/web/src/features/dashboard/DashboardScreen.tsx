'use client';

import { PLANS, type UserDTO } from '@gradify/shared';
import { FileText, FileUp, Plus } from 'lucide-react';
import Link from 'next/link';
import { EmptyState } from '@/components/common/EmptyState';
import { StatCard } from '@/components/common/StatCard';
import { PageContainer } from '@/components/layout/PageContainer';
import { PageHeader } from '@/components/layout/PageHeader';
import { Button } from '@/components/ui/button';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { useAuth } from '@/lib/auth/useAuth';
import { formatToday, greetingFor } from './greeting';
import { DASHBOARD } from './messages';

const formatNumber = (value: number) => value.toLocaleString('en');

/** /dashboard for the signed-in teacher. The shell renders pages only when signed in. */
export function Dashboard() {
  const { user } = useAuth();
  return user ? <DashboardScreen user={user} /> : null;
}

/**
 * Overview (DESIGN-NOTES 2.2 row 8). Exams and sessions arrive in later steps, so the numbers
 * are zero and the exams list is empty; the LIVE NOW banner shows only while a session runs.
 */
export function DashboardScreen({ user }: { user: UserDTO }) {
  // Teacher pages render in the browser only (the shell waits for the session), so the
  // browser's clock is safe to read here.
  const now = new Date();

  return (
    <PageContainer>
      <PageHeader title={greetingFor(user.name, now)} eyebrow={formatToday(now)} size="lg">
        <Button asChild variant="secondary">
          <Link href="/exams/new">
            <FileUp aria-hidden="true" />
            {DASHBOARD.importExam}
          </Link>
        </Button>
        <Button asChild>
          <Link href="/exams/new">
            <Plus aria-hidden="true" />
            {DASHBOARD.newExam}
          </Link>
        </Button>
      </PageHeader>

      <ul aria-label={DASHBOARD.statsLabel} className="grid grid-cols-2 gap-3.5 lg:grid-cols-4">
        <li>
          <StatCard label={DASHBOARD.stats.published} value="0" />
        </li>
        <li>
          <StatCard label={DASHBOARD.stats.activeNow} value="0" />
        </li>
        <li>
          <StatCard
            label={DASHBOARD.stats.attempts}
            value="0"
            trend={`of ${formatNumber(PLANS.free.attemptsPerMonth)}`}
          />
        </li>
        <li>
          <StatCard label={DASHBOARD.stats.averageScore} value="0%" />
        </li>
      </ul>

      <ExamsSection />
    </PageContainer>
  );
}

function ExamsSection() {
  return (
    <section aria-labelledby="dashboard-exams" className="rounded-card border bg-card">
      <Tabs defaultValue="all">
        <div className="flex flex-wrap items-center justify-between gap-3 px-5 pt-4 md:px-[22px]">
          <h2 id="dashboard-exams" className="text-card-title">
            {DASHBOARD.examsTitle}
          </h2>
          <TabsList aria-label={DASHBOARD.filterLabel}>
            {DASHBOARD.tabs.map((tab) => (
              <TabsTrigger key={tab.id} value={tab.id}>
                {tab.label}
              </TabsTrigger>
            ))}
          </TabsList>
        </div>
        {DASHBOARD.tabs.map((tab) => (
          <TabsContent key={tab.id} value={tab.id} className="pt-0">
            <EmptyState
              icon={FileText}
              title={DASHBOARD.empty.title}
              description={DASHBOARD.empty.description}
            >
              <Button asChild>
                <Link href="/exams/new">
                  <Plus aria-hidden="true" />
                  {DASHBOARD.newExam}
                </Link>
              </Button>
            </EmptyState>
          </TabsContent>
        ))}
      </Tabs>
    </section>
  );
}
