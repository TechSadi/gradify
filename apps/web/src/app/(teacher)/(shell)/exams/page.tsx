import type { Metadata } from 'next';
import { NotBuiltYet } from '@/components/common/NotBuiltYet';
import { PageContainer } from '@/components/layout/PageContainer';
import { PageHeader } from '@/components/layout/PageHeader';
import { Card } from '@/components/ui/card';

export const metadata: Metadata = { title: 'My exams' };

export default function ExamsPage() {
  return (
    <PageContainer>
      <PageHeader title="My exams" eyebrow="Exams" />
      <Card>
        <NotBuiltYet />
      </Card>
    </PageContainer>
  );
}
