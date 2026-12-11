import type { Metadata } from 'next';
import { NotBuiltYet } from '@/components/common/NotBuiltYet';
import { PageContainer } from '@/components/layout/PageContainer';
import { PageHeader } from '@/components/layout/PageHeader';
import { Card } from '@/components/ui/card';

export const metadata: Metadata = { title: 'Settings and publish' };

export default function PublishPage() {
  return (
    <PageContainer>
      <PageHeader title="Settings and publish" eyebrow="Exams" />
      <Card>
        <NotBuiltYet />
      </Card>
    </PageContainer>
  );
}
