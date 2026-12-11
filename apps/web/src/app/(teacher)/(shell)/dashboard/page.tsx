import type { Metadata } from 'next';
import { NotBuiltYet } from '@/components/common/NotBuiltYet';
import { PageContainer } from '@/components/layout/PageContainer';
import { PageHeader } from '@/components/layout/PageHeader';
import { Card } from '@/components/ui/card';

export const metadata: Metadata = { title: 'Overview' };

export default function DashboardPage() {
  return (
    <PageContainer>
      <PageHeader title="Overview" size="lg" />
      <Card>
        <NotBuiltYet />
      </Card>
    </PageContainer>
  );
}
