import {
  type Delivery,
  type DraftQuestion,
  examSchema,
  questionSchema,
  type UpdateExamInput,
} from '@gradify/shared';
import { api } from '@/lib/api';

const questionsPath = (examId: string) => `/api/exams/${examId}/questions`;

/** Autosaves finish even when the page is closed or refreshed. */
const AUTOSAVE = { method: 'PATCH', keepalive: true } as const;

export const saveQuestion = (examId: string, id: string, body: DraftQuestion) =>
  api(`${questionsPath(examId)}/${id}`, { ...AUTOSAVE, body, schema: questionSchema });

export const saveOrder = (examId: string, questionIds: string[]) =>
  api(`${questionsPath(examId)}/order`, { ...AUTOSAVE, body: { questionIds } });

export const saveDelivery = (examId: string, body: Delivery) =>
  api(`/api/exams/${examId}/delivery`, { ...AUTOSAVE, body });

export const saveDetails = (examId: string, body: UpdateExamInput) =>
  api(`/api/exams/${examId}`, { method: 'PATCH', body, schema: examSchema });

export const createQuestion = (examId: string, body: DraftQuestion) =>
  api(questionsPath(examId), { method: 'POST', body, schema: questionSchema });

export const copyQuestion = (examId: string, id: string) =>
  api(`${questionsPath(examId)}/${id}/duplicate`, { method: 'POST', schema: questionSchema });

export const deleteQuestion = (examId: string, id: string) =>
  api(`${questionsPath(examId)}/${id}`, { method: 'DELETE' });
