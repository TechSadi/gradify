import { createHash } from 'node:crypto';
import { type ExamSnapshot, examSnapshotSchema, type QuestionDTO } from '@gradify/shared';

interface ExamContent {
  title: string;
  instructions: string | null;
  timeLimitSec: number;
  /** In order, and ready to publish: run validateExam first. */
  questions: readonly QuestionDTO[];
}

interface VersionData {
  snapshot: ExamSnapshot;
  totalPoints: number;
  questionCount: number;
  contentHash: string;
}

/** What an `exam_versions` row stores of an exam. */
export function createVersionData(exam: ExamContent): VersionData {
  const snapshot = examSnapshotSchema.parse({
    title: exam.title,
    instructions: exam.instructions,
    timeLimitSec: exam.timeLimitSec,
    questions: exam.questions.map(({ id, type, stem, options, correct, matchRules, points }) => ({
      id,
      type,
      stem,
      options,
      correct,
      matchRules,
      points,
    })),
  });
  return {
    snapshot,
    totalPoints: snapshot.questions.reduce((total, { points }) => total + points, 0),
    questionCount: snapshot.questions.length,
    contentHash: createHash('sha256').update(canonicalJson(snapshot)).digest('hex'),
  };
}

/** JSON with sorted keys: JSONB doesn't keep their order, so a hash must not depend on it. */
function canonicalJson(value: unknown): string {
  return JSON.stringify(value, (_key, item: unknown) =>
    item !== null && typeof item === 'object' && !Array.isArray(item)
      ? Object.fromEntries(Object.entries(item).sort(([a], [b]) => (a < b ? -1 : 1)))
      : item,
  );
}
