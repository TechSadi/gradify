import { dashboardStatsSchema } from '@gradify/shared';
import { useQuery } from '@tanstack/react-query';
import { api } from '@/lib/api';

export const useDashboardStats = () =>
  useQuery({
    queryKey: ['dashboard', 'stats'],
    queryFn: ({ signal }) => api('/api/dashboard/stats', { schema: dashboardStatsSchema, signal }),
  });
