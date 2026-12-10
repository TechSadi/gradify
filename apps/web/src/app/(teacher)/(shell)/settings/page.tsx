import type { Metadata } from 'next';
import { NotBuiltYet } from '@/components/common/NotBuiltYet';
import { PageContainer } from '@/components/layout/PageContainer';
import { PageHeader } from '@/components/layout/PageHeader';
import { Card } from '@/components/ui/card';

export const metadata: Metadata = { title: 'Account settings' };

export default function SettingsPage() {
  return (
    <PageContainer width="narrow">
      <PageHeader title="Account settings" eyebrow="Settings" />
      <Card>
        <NotBuiltYet />
      </Card>
    </PageContainer>
  );
}
