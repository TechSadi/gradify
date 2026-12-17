import {
  type CreateExamInput,
  type DuplicateExamInput,
  examDetailSchema,
  type ExamDTO,
  examListSchema,
  examSchema,
} from '@gradify/shared';
import { queryOptions, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/lib/api';

const LIST_KEY = ['exams', 'list'] as const;
/** Everything whose numbers change with an exam. */
const DASHBOARD_KEY = ['dashboard'] as const;

/** Every exam, last edited first. The pages filter it by tab and text. */
export const useExams = () =>
  useQuery({
    queryKey: LIST_KEY,
    queryFn: ({ signal }) => api('/api/exams', { schema: examListSchema, signal }),
  });

export const examQuery = (id: string) =>
  queryOptions({
    queryKey: ['exams', 'detail', id],
    queryFn: ({ signal }) => api(`/api/exams/${id}`, { schema: examDetailSchema, signal }),
  });

/** Shows the change at once, then asks the API again. */
function useListUpdate() {
  const client = useQueryClient();
  return (change: (exams: ExamDTO[]) => ExamDTO[]) => {
    client.setQueryData<ExamDTO[]>(LIST_KEY, (exams) => exams && change(exams));
    void client.invalidateQueries({ queryKey: LIST_KEY });
    void client.invalidateQueries({ queryKey: DASHBOARD_KEY });
  };
}

export function useCreateExam() {
  const update = useListUpdate();
  return useMutation({
    mutationFn: (body: CreateExamInput) =>
      api('/api/exams', { method: 'POST', body, schema: examSchema }),
    onSuccess: (exam) => update((exams) => [exam, ...exams]),
  });
}

export function useDuplicateExam() {
  const update = useListUpdate();
  return useMutation({
    mutationFn: ({ id, changes = {} }: { id: string; changes?: DuplicateExamInput }) =>
      api(`/api/exams/${id}/duplicate`, { method: 'POST', body: changes, schema: examSchema }),
    onSuccess: (copy) => update((exams) => [copy, ...exams]),
  });
}

export function useDeleteExam() {
  const client = useQueryClient();
  const update = useListUpdate();
  return useMutation({
    mutationFn: (id: string) => api(`/api/exams/${id}`, { method: 'DELETE' }),
    onSuccess: (_, id) => {
      client.removeQueries({ queryKey: examQuery(id).queryKey });
      update((exams) => exams.filter((exam) => exam.id !== id));
    },
  });
}
