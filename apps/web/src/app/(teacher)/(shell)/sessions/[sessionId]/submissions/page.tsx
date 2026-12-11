import type { Metadata } from 'next';
import { NotBuiltYet } from '@/components/common/NotBuiltYet';
import { PageContainer } from '@/components/layout/PageContainer';
import { PageHeader } from '@/components/layout/PageHeader';
import { Card } from '@/components/ui/card';

export const metadata: Metadata = { title: 'Student submissions' };

export default function SubmissionsPage() {
  return (
    <PageContainer>
      <PageHeader title="Student submissions" eyebrow="Analytics" />
      <Card>
        <NotBuiltYet />
      </Card>
    </PageContainer>
  );
}
