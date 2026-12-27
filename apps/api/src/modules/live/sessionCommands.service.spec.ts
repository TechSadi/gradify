import { Logger } from '@nestjs/common';
import { KeyedLock } from '../../lib/keyedLock';
import type { PrismaService } from '../../prisma/prisma.service';
import type { DeadlineScheduler } from '../../realtime/deadlineScheduler';
import type { Presence } from '../../realtime/presence';
import type { SocketHub } from '../../realtime/socketHub';
import type { AttemptsService } from '../attempts/attempts.service';
import type { AuditService } from '../audit/audit.service';
import type { EmailService } from '../email/email.service';
import type { LiveService } from './live.service';
import { SessionCommandsService } from './sessionCommands.service';

describe('SessionCommandsService.closeWindow', () => {
  let queryRaw: jest.Mock;
  let record: jest.Mock;
  let sessionEnded: jest.Mock;
  let setWindowCloser: jest.Mock;
  /** Every event sent, with the room it went to. */
  let sent: [room: string, event: string, payload: unknown][];
  let commands: SessionCommandsService;
  /** The lookup for the results-ready email. */
  let findUnique: jest.Mock;
  let sendResultsReady: jest.Mock;
  /** Work handed to the scheduler, which shutdown waits for. */
  let tracked: Promise<unknown>[];
  let logWarn: jest.SpyInstance;
  const toNotify = { notifyResultsReady: true, attempts: [{ id: 'a' }] };
  const found = ({ notifyResultsReady, attempts }: typeof toNotify) => ({
    exam: { title: 'Biology' },
    owner: { id: 't', email: 't@example.com', notifyResultsReady },
    attempts,
  });

  afterEach(() => logWarn.mockRestore());
  beforeEach(() => {
    logWarn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    findUnique = jest.fn().mockResolvedValue(found(toNotify));
    sendResultsReady = jest.fn().mockResolvedValue(undefined);
    tracked = [];
    queryRaw = jest.fn().mockResolvedValue([{ owner_id: 't' }]);
    record = jest.fn().mockResolvedValue(undefined);
    sessionEnded = jest.fn();
    setWindowCloser = jest.fn();
    sent = [];
    const room = (name: string) => (id: string) => ({
      emit: (event: string, payload: unknown) => sent.push([`${name}:${id}`, event, payload]),
    });
    commands = new SessionCommandsService(
      {
        transaction: (run: (tx: unknown) => Promise<unknown>) => run({ $queryRaw: queryRaw }),
        examSession: { findUnique },
      } as unknown as PrismaService,
      new KeyedLock(),
      {} as LiveService,
      {} as AttemptsService,
      { record } as unknown as AuditService,
      {
        sessionEnded,
        setWindowCloser,
        setLiveEnder: jest.fn(),
        track: (work: Promise<unknown>) => {
          tracked.push(work);
          return work;
        },
      } as unknown as DeadlineScheduler,
      {} as Presence,
      {
        toSessionStudents: room('students'),
        toSessionTeachers: room('teachers'),
        toTeacher: room('teacher'),
      } as unknown as SocketHub,
      { sendResultsReady } as unknown as EmailService,
    );
  });

  it('is what the scheduler calls when a window closes', async () => {
    commands.onModuleInit();
    const [closer] = setWindowCloser.mock.calls[0] as [(sessionId: string) => Promise<boolean>];

    expect(await closer('s')).toBe(true);

    expect(queryRaw).toHaveBeenCalledTimes(1);
  });

  it('ends the session with window_closed and tells the students and the teacher', async () => {
    expect(await commands.closeWindow('s')).toBe(true);

    const [sql, ...values] = queryRaw.mock.calls[0] as [TemplateStringsArray, ...unknown[]];
    expect(sql.join('?')).toMatch(/window_closed/);
    expect(values).toContain('s');
    expect(record).toHaveBeenCalledTimes(1);
    expect(sessionEnded).toHaveBeenCalledWith('s');
    const ended = { sessionId: 's', reason: 'window_closed', serverNow: expect.any(Number) };
    expect(sent).toEqual([
      ['students:s', 'session:ended', ended],
      ['teachers:s', 'session:ended', ended],
      ['teacher:t', 'sessions:changed', { sessionId: 's' }],
    ]);
  });

  it('sends nothing when the window was already ended', async () => {
    queryRaw.mockResolvedValue([]);

    expect(await commands.closeWindow('s')).toBe(false);

    expect(record).not.toHaveBeenCalled();
    expect(sent).toEqual([]);
    expect(tracked).toEqual([]);
  });

  it('fails without telling anyone when the close is rolled back, so it is tried again', async () => {
    record.mockRejectedValue(new Error('down'));

    await expect(commands.closeWindow('s')).rejects.toThrow('down');

    expect(sessionEnded).not.toHaveBeenCalled();
    expect(sent).toEqual([]);
    expect(tracked).toEqual([]);
  });

  it('emails the owner that the results are ready, without waiting for it', async () => {
    let finish = () => {};
    sendResultsReady.mockReturnValue(new Promise<void>((resolve) => (finish = resolve)));

    expect(await commands.closeWindow('s')).toBe(true);
    // The lock is free again while the email is still being sent.
    queryRaw.mockResolvedValue([]);
    expect(await commands.closeWindow('s')).toBe(false);

    expect(tracked).toHaveLength(1);
    finish();
    await Promise.all(tracked);
    expect(sendResultsReady).toHaveBeenCalledTimes(1);
    expect(sendResultsReady).toHaveBeenCalledWith({
      to: 't@example.com',
      userId: 't',
      examTitle: 'Biology',
      sessionId: 's',
    });
  });

  it.each([
    ['the owner turned it off', found({ ...toNotify, notifyResultsReady: false })],
    ['nobody started', found({ ...toNotify, attempts: [] })],
    ['the session is gone', null],
  ])('sends no email when %s', async (_why, row) => {
    findUnique.mockResolvedValue(row);

    expect(await commands.closeWindow('s')).toBe(true);
    await Promise.all(tracked);

    expect(findUnique).toHaveBeenCalledTimes(1);
    expect(sendResultsReady).not.toHaveBeenCalled();
    expect(logWarn).not.toHaveBeenCalled();
  });

  it.each([
    ['lookup', () => findUnique],
    ['send', () => sendResultsReady],
  ])('still closes when the %s fails, and logs the session but no address', async (_what, mock) => {
    mock().mockRejectedValue(new Error('refused t@example.com'));

    expect(await commands.closeWindow('s')).toBe(true);
    await expect(Promise.all(tracked)).resolves.toBeDefined();

    expect(logWarn).toHaveBeenCalledTimes(1);
    expect(logWarn.mock.calls[0]?.[0]).toMatchObject({ sessionId: 's' });
    const [fields] = logWarn.mock.calls[0] as [Record<string, unknown>];
    expect(Object.values(fields).join()).not.toContain('t@example.com');
  });
});

describe('SessionCommandsService.end', () => {
  const FULL_CLASS = 150;
  const CONCURRENCY = 3;
  let finalize: jest.Mock;
  let sessionUpdate: jest.Mock;
  let record: jest.Mock;
  let commands: SessionCommandsService;
  let running: number;
  let mostRunning: number;
  let sendResultsReady: jest.Mock;

  beforeEach(() => {
    sendResultsReady = jest.fn();
    running = 0;
    mostRunning = 0;
    finalize = jest.fn(async () => {
      mostRunning = Math.max(mostRunning, ++running);
      await new Promise((resolve) => setImmediate(resolve));
      running--;
      return { transitioned: true };
    });
    sessionUpdate = jest.fn().mockResolvedValue(1);
    record = jest.fn().mockResolvedValue(undefined);
    const open = Array.from({ length: FULL_CLASS }, (_, i) => ({ id: `a${i}` }));
    const room = () => ({ emit: jest.fn() });
    commands = new SessionCommandsService(
      {
        examSession: { findUniqueOrThrow: async () => ({ state: 'running' }) },
        attempt: { findMany: jest.fn().mockResolvedValueOnce(open).mockResolvedValue([]) },
        transaction: (run: (tx: unknown) => Promise<unknown>) =>
          run({ $executeRaw: sessionUpdate }),
      } as unknown as PrismaService,
      new KeyedLock(),
      { assertOwner: async () => undefined } as unknown as LiveService,
      { finalize } as unknown as AttemptsService,
      { record } as unknown as AuditService,
      { sessionEnded: jest.fn() } as unknown as DeadlineScheduler,
      {} as Presence,
      {
        toSessionStudents: room,
        toSessionTeachers: room,
        toTeacher: room,
      } as unknown as SocketHub,
      { sendResultsReady } as unknown as EmailService,
    );
  });

  it('submits a full class a few at a time, each attempt once', async () => {
    expect(await commands.end('t', 's')).toEqual({ submitted: FULL_CLASS });

    expect(mostRunning).toBe(CONCURRENCY);
    expect(new Set(finalize.mock.calls.map(([id]) => id)).size).toBe(FULL_CLASS);
    expect(finalize).toHaveBeenCalledTimes(FULL_CLASS);
    expect(sendResultsReady).not.toHaveBeenCalled();
  });

  it('counts only the attempts it submitted itself', async () => {
    finalize.mockImplementation(async (id: string) => ({ transitioned: id !== 'a7' }));

    expect(await commands.end('t', 's')).toEqual({ submitted: FULL_CLASS - 1 });
  });

  it('fails when a submit fails, once the others in flight have settled', async () => {
    const settle = finalize.getMockImplementation() as () => Promise<unknown>;
    finalize.mockImplementation(async (id: string) => {
      if (id === 'a1' || id === 'a2') throw new Error(`down ${id}`);
      return settle();
    });

    await expect(commands.end('t', 's')).rejects.toThrow('down a1');

    expect(running).toBe(0);
    // Nothing new starts after the failure, and the session stays open to be ended again.
    expect(finalize.mock.calls.length).toBeLessThanOrEqual(CONCURRENCY);
    expect(sessionUpdate).not.toHaveBeenCalled();
    expect(record).not.toHaveBeenCalled();
  });
});
