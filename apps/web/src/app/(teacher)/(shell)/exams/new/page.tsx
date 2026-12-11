import type { Metadata } from 'next';
import { NotBuiltYet } from '@/components/common/NotBuiltYet';
import { PageContainer } from '@/components/layout/PageContainer';
import { PageHeader } from '@/components/layout/PageHeader';
import { Card } from '@/components/ui/card';

export const metadata: Metadata = { title: 'New exam' };

export default function NewExamPage() {
  return (
    <PageContainer width="narrow">
      <PageHeader title="Create a new exam" eyebrow="Exams / New exam" />
      <Card>
        <NotBuiltYet />
      </Card>
    </PageContainer>
  );
}
