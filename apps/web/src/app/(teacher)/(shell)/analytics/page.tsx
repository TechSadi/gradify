import type { Metadata } from 'next';
import { NotBuiltYet } from '@/components/common/NotBuiltYet';
import { PageContainer } from '@/components/layout/PageContainer';
import { PageHeader } from '@/components/layout/PageHeader';
import { Card } from '@/components/ui/card';

export const metadata: Metadata = { title: 'Analytics' };

export default function AnalyticsPage() {
  return (
    <PageContainer>
      <PageHeader title="Analytics" />
      <Card>
        <NotBuiltYet />
      </Card>
    </PageContainer>
  );
}
