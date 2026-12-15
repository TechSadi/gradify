import type { Metadata } from 'next';
import { Dashboard } from '@/features/dashboard/DashboardScreen';

export const metadata: Metadata = { title: 'Overview' };

export default function DashboardPage() {
  return <Dashboard />;
}
