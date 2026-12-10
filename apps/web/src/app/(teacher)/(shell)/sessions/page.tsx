import type { Metadata } from 'next';
import { NotBuiltYet } from '@/components/common/NotBuiltYet';
import { PageContainer } from '@/components/layout/PageContainer';
import { PageHeader } from '@/components/layout/PageHeader';
import { Card } from '@/components/ui/card';

export const metadata: Metadata = { title: 'Sessions' };

export default function SessionsPage() {
  return (
    <PageContainer>
      <PageHeader title="Live and scheduled sessions" eyebrow="Sessions" />
      <Card>
        <NotBuiltYet />
      </Card>
    </PageContainer>
  );
}
