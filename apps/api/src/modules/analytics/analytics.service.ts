import { matchRulesSchema, sessionResultsSchema } from '@gradify/shared';
import { Inject, Injectable, Logger, type OnModuleDestroy, Optional } from '@nestjs/common';
import { z } from 'zod';
import type { Prisma } from '../../generated/prisma/client';
import { reportError } from '../../lib/sentry';
import { PrismaService } from '../../prisma/prisma.service';
import { buildStats, type ResultsStats, type StatsQuestion, toHundredths } from './stats';

/** Options, a provider so tests can change the timing. */
export const ANALYTICS_OPTIONS = Symbol('ANALYTICS_OPTIONS');
export interface AnalyticsOptions {
  /** A session's cache is rebuilt at most once per this, after the first change. */
  rebuildMs?: number;
}

/** Ending a session submits every attempt; this gathers those into one or two rebuilds. */
export const STATS_REBUILD_MS = 1_000;

/** What the cache is up to date with. A change to any of these makes it stale. */
const watermarkSchema = z.strictObject({
  submitted: z.int().min(0),
  lastSubmittedAt: z.iso.datetime().nullable(),
  participants: z.int().min(0),
});
type Watermark = z.infer<typeof watermarkSchema>;

const { summary, distribution, questions } = sessionResultsSchema.shape;
/** `session_stats.data`. Aggregates only: never a student's answers. */
const storedStatsSchema = z.strictObject({
  watermark: watermarkSchema,
  summary,
  distribution,
  questions,
});
type StoredStats = z.infer<typeof storedStatsSchema>;

export type FreshStats = ResultsStats & { computedAt: string };

/**
 * What the stats read from a snapshot question: id, prompt, type, MCQ option texts and the match
 * rules. The answer keys are not read; nothing of the snapshot leaves this service except through
 * the aggregates. A question that can't be read is left out, and an unreadable snapshot has none.
 */
const base = { id: z.uuid(), stem: z.string() };
const snapshotQuestionSchema = z.discriminatedUnion('type', [
  z.object({
    ...base,
    type: z.literal('mcq'),
    options: z.array(z.object({ id: z.string(), text: z.string() })),
  }),
  z.object({ ...base, type: z.literal('true_false') }),
  z.object({ ...base, type: z.literal('fill_blank'), matchRules: matchRulesSchema }),
]);
const snapshotQuestionsSchema = z
  .object({ questions: z.array(z.unknown()).catch([]) })
  .catch({ questions: [] })
  .transform(({ questions }) =>
    questions.flatMap((question): StatsQuestion[] => {
      const parsed = snapshotQuestionSchema.safeParse(question);
      if (!parsed.success) return [];
      const { data } = parsed;
      // Only the fields the stats use, so no other key of the snapshot is carried along.
      switch (data.type) {
        case 'mcq':
          return [
            {
              id: data.id,
              stem: data.stem,
              type: 'mcq',
              options: data.options.map(({ id, text }) => ({ id, text })),
            },
          ];
        case 'true_false':
          return [{ id: data.id, stem: data.stem, type: 'true_false' }];
        case 'fill_blank':
          return [
            { id: data.id, stem: data.stem, type: 'fill_blank', matchRules: data.matchRules },
          ];
      }
    }),
  );

interface Rebuild {
  timer: NodeJS.Timeout | null;
  running: boolean;
  /** A change arrived while the rebuild ran: rebuild once more after it. */
  again: boolean;
}

/**
 * The session_stats cache (docs/ARCHITECTURE.md, Results, analytics and exports). Submits
 * schedule a rebuild (coalesced per session); reading checks the cache against a cheap count of
 * the session's submitted attempts and participants and rebuilds it first when it is stale.
 * Depends only on Prisma, so the attempts module can import it.
 */
@Injectable()
export class AnalyticsService implements OnModuleDestroy {
  private readonly logger = new Logger('AnalyticsService');
  private readonly rebuilds = new Map<string, Rebuild>();
  private readonly rebuildMs: number;
  private idleWaiters: (() => void)[] = [];
  private stopped = false;

  constructor(
    private readonly prisma: PrismaService,
    @Optional() @Inject(ANALYTICS_OPTIONS) options: AnalyticsOptions = {},
  ) {
    this.rebuildMs = options.rebuildMs ?? STATS_REBUILD_MS;
  }

  /** The session's stats, rebuilt first when missing or stale. */
  async getFresh(sessionId: string): Promise<FreshStats> {
    const row = await this.prisma.sessionStats.findUnique({
      where: { sessionId },
      select: { computedAt: true, data: true },
    });
    const stored = row ? storedStatsSchema.safeParse(row.data) : null;
    if (row && stored?.success) {
      const current = await this.watermarkOf(sessionId);
      if (sameWatermark(stored.data.watermark, current)) {
        return toFresh(stored.data, row.computedAt);
      }
    }
    const computed = await this.compute(sessionId);
    if (!computed) throw new Error(`No session ${sessionId}`);
    return computed;
  }

  /** Works the stats out from the database and stores them. Null when the session is gone. */
  async compute(sessionId: string): Promise<FreshStats | null> {
    const session = await this.prisma.examSession.findUnique({
      where: { id: sessionId },
      select: { version: { select: { snapshot: true } } },
    });
    if (!session) return null;
    // Read first: a submit landing meanwhile then makes the cache stale instead of being missed.
    const watermark = await this.watermarkOf(sessionId);
    const attempts = await this.prisma.attempt.findMany({
      where: { sessionId, status: 'submitted', score: { not: null } },
      select: { id: true, score: true, maxScore: true, durationSec: true },
    });
    // The submitted answers, read here only to be aggregated: they never leave this method.
    const answers = await this.prisma.answer.findMany({
      where: { attempt: { sessionId, status: 'submitted' } },
      select: {
        attemptId: true,
        questionId: true,
        isCorrect: true,
        response: true,
        timeSpentMs: true,
      },
    });

    const stats = buildStats({
      participants: watermark.participants,
      attempts: attempts.map(({ id, score, maxScore, durationSec }) => ({
        id,
        score: toHundredths(score ?? 0),
        maxScore: toHundredths(maxScore),
        durationSec,
      })),
      questions: snapshotQuestionsSchema.parse(session.version.snapshot),
      answers,
    });
    const data: StoredStats = { watermark, ...stats };
    const computedAt = new Date();
    const json = data as unknown as Prisma.InputJsonObject;
    await this.prisma.sessionStats.upsert({
      where: { sessionId },
      create: { sessionId, computedAt, data: json },
      update: { computedAt, data: json },
    });
    return toFresh(data, computedAt);
  }

  /**
   * After a submit: rebuild the session's cache once `rebuildMs` has passed, with every other
   * change of that time. Nothing is left running once it is done; failures are only logged.
   */
  scheduleRebuild(sessionId: string): void {
    if (this.stopped) return;
    const rebuild = this.rebuilds.get(sessionId);
    if (rebuild) {
      if (rebuild.running) rebuild.again = true;
      return;
    }
    const created: Rebuild = { timer: null, running: false, again: false };
    this.rebuilds.set(sessionId, created);
    this.arm(sessionId, created);
  }

  /** Sessions with a rebuild due or running, for tests. */
  pendingSessions(): number {
    return this.rebuilds.size;
  }

  /** Resolves once no rebuild is due or running, for tests. */
  settled(): Promise<void> {
    if (this.rebuilds.size === 0) return Promise.resolve();
    return new Promise((resolve) => this.idleWaiters.push(resolve));
  }

  async onModuleDestroy(): Promise<void> {
    this.stopped = true;
    for (const rebuild of this.rebuilds.values()) {
      if (rebuild.timer) clearTimeout(rebuild.timer);
      rebuild.timer = null;
      rebuild.again = false;
    }
    for (const [sessionId, rebuild] of this.rebuilds) {
      if (!rebuild.running) this.rebuilds.delete(sessionId);
    }
    if (this.rebuilds.size === 0) this.notifyIdle();
    // A rebuild already running finishes, so it doesn't use a closed connection.
    await this.settled();
  }

  private arm(sessionId: string, rebuild: Rebuild): void {
    rebuild.timer = setTimeout(() => {
      rebuild.timer = null;
      void this.run(sessionId, rebuild);
    }, this.rebuildMs);
    // Never keeps the process (or Jest) alive.
    rebuild.timer.unref();
  }

  private async run(sessionId: string, rebuild: Rebuild): Promise<void> {
    rebuild.running = true;
    try {
      await this.compute(sessionId);
    } catch (error) {
      this.logger.error({ err: error, sessionId }, 'Rebuilding the session stats failed');
      reportError(error, { method: 'job', route: 'session-stats' });
    }
    rebuild.running = false;
    if (rebuild.again && !this.stopped) {
      rebuild.again = false;
      this.arm(sessionId, rebuild);
      return;
    }
    this.rebuilds.delete(sessionId);
    if (this.rebuilds.size === 0) this.notifyIdle();
  }

  private notifyIdle(): void {
    const waiters = this.idleWaiters;
    this.idleWaiters = [];
    for (const resolve of waiters) resolve();
  }

  /** Two cheap queries on indexed columns. */
  private async watermarkOf(sessionId: string): Promise<Watermark> {
    const submitted = await this.prisma.attempt.aggregate({
      where: { sessionId, status: 'submitted' },
      _count: { _all: true },
      _max: { submittedAt: true },
    });
    const participants = await this.prisma.participant.count({ where: { sessionId } });
    return {
      submitted: submitted._count._all,
      lastSubmittedAt: submitted._max.submittedAt?.toISOString() ?? null,
      participants,
    };
  }
}

const sameWatermark = (a: Watermark, b: Watermark): boolean =>
  a.submitted === b.submitted &&
  a.lastSubmittedAt === b.lastSubmittedAt &&
  a.participants === b.participants;

function toFresh({ summary, distribution, questions }: StoredStats, computedAt: Date): FreshStats {
  return { summary, distribution, questions, computedAt: computedAt.toISOString() };
}
