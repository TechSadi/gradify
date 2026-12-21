import { KeyedLock } from '../../lib/keyedLock';
import type { PrismaService } from '../../prisma/prisma.service';
import type { DeadlineScheduler } from '../../realtime/deadlineScheduler';
import type { Presence } from '../../realtime/presence';
import type { SocketHub } from '../../realtime/socketHub';
import type { AttemptsService } from '../attempts/attempts.service';
import type { AuditService } from '../audit/audit.service';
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

  beforeEach(() => {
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
      } as unknown as PrismaService,
      new KeyedLock(),
      {} as LiveService,
      {} as AttemptsService,
      { record } as unknown as AuditService,
      { sessionEnded, setWindowCloser, setLiveEnder: jest.fn() } as unknown as DeadlineScheduler,
      {} as Presence,
      {
        toSessionStudents: room('students'),
        toSessionTeachers: room('teachers'),
        toTeacher: room('teacher'),
      } as unknown as SocketHub,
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
  });

  it('fails without telling anyone when the close is rolled back, so it is tried again', async () => {
    record.mockRejectedValue(new Error('down'));

    await expect(commands.closeWindow('s')).rejects.toThrow('down');

    expect(sessionEnded).not.toHaveBeenCalled();
    expect(sent).toEqual([]);
  });
});
