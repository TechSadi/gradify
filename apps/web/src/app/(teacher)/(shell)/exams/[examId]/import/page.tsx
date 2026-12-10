import type { Metadata } from 'next';
import { NotBuiltYet } from '@/components/common/NotBuiltYet';
import { PageContainer } from '@/components/layout/PageContainer';
import { PageHeader } from '@/components/layout/PageHeader';
import { Card } from '@/components/ui/card';

export const metadata: Metadata = { title: 'Import questions' };

export default function ImportPage() {
  return (
    <PageContainer>
      <PageHeader title="Import questions" eyebrow="Exams" />
      <Card>
        <NotBuiltYet />
      </Card>
    </PageContainer>
  );
}
