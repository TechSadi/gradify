import { type PublishExamInput, publishResultSchema } from '@gradify/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { markExamStale } from '@/features/exams/api';
import { api } from '@/lib/api';

export function usePublishExam(examId: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (body: PublishExamInput) =>
      api(`/api/exams/${examId}/publish`, { method: 'POST', body, schema: publishResultSchema }),
    onSuccess: () => markExamStale(client, examId),
  });
}
