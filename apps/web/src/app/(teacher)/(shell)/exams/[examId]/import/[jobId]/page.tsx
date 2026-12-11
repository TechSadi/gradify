import type { Metadata } from 'next';
import { NotBuiltYet } from '@/components/common/NotBuiltYet';
import { PageContainer } from '@/components/layout/PageContainer';
import { PageHeader } from '@/components/layout/PageHeader';
import { Card } from '@/components/ui/card';

export const metadata: Metadata = { title: 'Review import' };

export default function ImportReviewPage() {
  return (
    <PageContainer>
      <PageHeader title="Review import" eyebrow="Exams" />
      <Card>
        <NotBuiltYet />
      </Card>
    </PageContainer>
  );
}
