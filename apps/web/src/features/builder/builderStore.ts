import type {
  Delivery,
  ExamDetailDTO,
  QuestionDTO,
  QuestionType,
  UpdateExamInput,
} from '@gradify/shared';
import { ApiError } from '@/lib/apiErrors';
import {
  copyQuestion,
  createQuestion,
  deleteQuestion,
  saveDelivery,
  saveDetails,
  saveOrder,
  saveQuestion,
} from './api';
import { hasValidPoints, move, newQuestion, toDraft } from './questionDraft';
import { SaveConflict, SaveQueue, type SaveState } from './saveQueue';

/** How long the teacher pauses before a change is saved. */
export const BUILDER_SAVE_DELAY_MS = 800;

const ORDER = 'order';
const DELIVERY = 'delivery';

export interface BuilderState {
  exam: ExamDetailDTO;
  save: SaveState;
}

interface BuilderEvents {
  /** Something was saved, so other screens' copies of this exam are old. */
  onSaved: () => void;
  /** Another tab changed this exam: what is on screen no longer matches it. */
  onConflict: () => void;
}

/** A question or the exam is gone, or the order names other questions than the exam has. */
const isConflict = (key: string, error: unknown) =>
  error instanceof ApiError &&
  (error.code === 'NOT_FOUND' || (key === ORDER && error.code === 'VALIDATION_ERROR'));

/**
 * The exam being edited. What is on screen is the truth: changes show at once and are saved
 * behind it (docs/ARCHITECTURE.md, Builder saves). Adding, copying and deleting a question wait
 * for the API, which decides about ids and limits.
 */
export class BuilderStore {
  private state: BuilderState;
  private isOpen = false;
  private readonly listeners = new Set<() => void>();
  private readonly queue: SaveQueue;
  /** Points that can't be saved keep the last ones that could. */
  private readonly savedPoints: Map<string, number>;

  constructor(
    exam: ExamDetailDTO,
    private readonly events: BuilderEvents,
  ) {
    this.state = { exam, save: 'saved' };
    this.savedPoints = new Map(exam.questions.map(({ id, points }) => [id, points]));
    this.queue = new SaveQueue({
      save: (key) => this.save(key),
      isConflict,
      onConflict: () => this.onConflict(),
      onState: (save) => this.set({ save }),
      debounceMs: BUILDER_SAVE_DELAY_MS,
    });
  }

  readonly getState = (): BuilderState => this.state;
  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  updateQuestion(id: string, change: (question: QuestionDTO) => QuestionDTO): void {
    this.setQuestions((questions) =>
      questions.map((question) => {
        if (question.id !== id) return question;
        const changed = change(question);
        if (hasValidPoints(changed)) this.savedPoints.set(id, changed.points);
        return changed;
      }),
    );
    this.queue.edit(id);
  }

  moveQuestion(id: string, to: number): void {
    const from = this.state.exam.questions.findIndex((question) => question.id === id);
    if (from < 0 || from === to || to < 0 || to >= this.state.exam.questions.length) return;
    this.setQuestions((questions) => move(questions, from, to));
    this.queue.edit(ORDER);
  }

  setDelivery(changes: Partial<Delivery>): void {
    this.setExam({ delivery: { ...this.state.exam.delivery, ...changes } });
    this.queue.edit(DELIVERY);
  }

  updateDetails(changes: UpdateExamInput): Promise<void> {
    return this.change(async () => {
      const { title, course, timeLimitSec } = await saveDetails(this.state.exam.id, changes);
      const { instructions = this.state.exam.instructions } = changes;
      this.setExam({ title, course, timeLimitSec, instructions });
    });
  }

  /** Adds an empty question at the end and returns its id. */
  addQuestion(type: QuestionType): Promise<string> {
    return this.change(async () => {
      const question = await createQuestion(this.state.exam.id, newQuestion(type));
      this.insert(question, this.state.exam.questions.length);
      return question.id;
    });
  }

  /** Puts a copy right after the original and returns its id. */
  duplicateQuestion(id: string): Promise<string> {
    return this.change(async () => {
      const copy = await copyQuestion(this.state.exam.id, id);
      const original = this.state.exam.questions.findIndex((question) => question.id === id);
      this.insert(copy, original + 1);
      return copy.id;
    });
  }

  deleteQuestion(id: string): Promise<void> {
    return this.change(async () => {
      await deleteQuestion(this.state.exam.id, id);
      this.setQuestions((questions) => questions.filter((question) => question.id !== id));
      this.queue.forget(id);
    });
  }

  open(): void {
    this.isOpen = true;
  }

  /** The teacher goes to another screen: saves what is left, with nothing to reload after it. */
  close(): void {
    this.isOpen = false;
    void this.flush();
  }

  flush(): Promise<void> {
    return this.queue.flush();
  }

  /** Saves everything, also what is being sent now. Rejects when that fails. */
  saveAll(): Promise<void> {
    return this.queue.run(() => Promise.resolve());
  }

  /** For a page that is going away. */
  sendNow(): void {
    this.queue.sendNow();
  }

  private onConflict(): void {
    if (this.isOpen) this.events.onConflict();
  }

  /** Runs after everything typed so far is saved. */
  private change<T>(task: () => Promise<T>): Promise<T> {
    return this.queue.run(async () => {
      try {
        const result = await task();
        this.events.onSaved();
        return result;
      } catch (error) {
        if (!isConflict('', error)) throw error;
        this.onConflict();
        throw new SaveConflict();
      }
    });
  }

  /** Reads the content at the moment of sending, so one request covers every edit before it. */
  private async save(key: string): Promise<void> {
    const { id: examId, questions, delivery } = this.state.exam;
    if (key === ORDER) {
      await saveOrder(
        examId,
        questions.map(({ id }) => id),
      );
    } else if (key === DELIVERY) {
      await saveDelivery(examId, delivery);
    } else {
      const question = questions.find(({ id }) => id === key);
      if (!question) return;
      await saveQuestion(examId, key, toDraft(question, this.savedPoints.get(key) ?? 1));
    }
    this.events.onSaved();
  }

  private insert(question: QuestionDTO, at: number): void {
    this.savedPoints.set(question.id, question.points);
    this.setQuestions((questions) => [...questions.slice(0, at), question, ...questions.slice(at)]);
  }

  private setQuestions(change: (questions: QuestionDTO[]) => QuestionDTO[]): void {
    this.setExam({ questions: change(this.state.exam.questions) });
  }

  private setExam(changes: Partial<ExamDetailDTO>): void {
    this.set({ exam: { ...this.state.exam, ...changes } });
  }

  private set(changes: Partial<BuilderState>): void {
    this.state = { ...this.state, ...changes };
    for (const listener of this.listeners) listener();
  }
}
