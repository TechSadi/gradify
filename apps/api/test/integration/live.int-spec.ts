import { randomUUID } from 'node:crypto';
import {
  ERROR_MESSAGES,
  type JoinResponse,
  joinResponseSchema,
  ROSTER_BATCH_MS,
  type ServerEventName,
  type ServerEventPayloads,
} from '@gradify/shared';
import { TokensService } from '../../src/modules/auth/tokens';
import { JOIN_MIN_RESPONSE_MS } from '../../src/modules/student/join.guard';
import { PRESENCE_OPTIONS } from '../../src/realtime/presence';
import { createTestApp, TEST_ORIGIN, type TestApp } from '../support/app';
import { createTestDatabase, type TestDatabase } from '../support/database';
import { createExamSession, createParticipant, createTeacher } from '../support/factories';
import {
  type ClientSocket,
  closeSockets,
  connectSocket,
  emitAck,
  listenTestApp,
} from '../support/socket';

/** Shorter than 10 s, so a closed socket shows as disconnected quickly, but longer than a batch. */
const GRACE_MS = 2_000;
/** Slack for the event loop and the database on a slow CI machine. */
const MARGIN_MS = 500;

const refused = (code: keyof typeof ERROR_MESSAGES) => ({
  ok: false,
  error: { code, message: ERROR_MESSAGES[code] },
});

type Payload<E extends ServerEventName> = ServerEventPayloads[E];

/** Every `event` the socket receives from now on. */
function record<E extends ServerEventName>(socket: ClientSocket, event: E): Payload<E>[] {
  const received: Payload<E>[] = [];
  (socket.on as (event: string, listener: (payload: Payload<E>) => void) => void)(
    event,
    (payload) => received.push(payload),
  );
  return received;
}

/** The first `event` matching `match`, or a rejection after `timeoutMs`. */
function waitFor<E extends ServerEventName>(
  socket: ClientSocket,
  event: E,
  match: (payload: Payload<E>) => boolean,
  timeoutMs: number,
): Promise<Payload<E>> {
  return new Promise((resolve, reject) => {
    const on = socket.on as (event: string, listener: (payload: Payload<E>) => void) => void;
    const off = socket.off as (event: string, listener: (payload: Payload<E>) => void) => void;
    const listener = (payload: Payload<E>) => {
      if (!match(payload)) return;
      clearTimeout(timer);
      off.call(socket, event, listener);
      resolve(payload);
    };
    const timer = setTimeout(() => {
      off.call(socket, event, listener);
      reject(new Error(`No matching ${event} within ${timeoutMs} ms`));
    }, timeoutMs);
    on.call(socket, event, listener);
  });
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

describe('live classroom (lobby and roster)', () => {
  let db: TestDatabase;
  let t: TestApp;
  let tokens: TokensService;
  let url: string;

  beforeAll(async () => {
    db = await createTestDatabase();
    t = await createTestApp(db, {
      overrides: [
        { provide: JOIN_MIN_RESPONSE_MS, useValue: 0 },
        { provide: PRESENCE_OPTIONS, useValue: { graceMs: GRACE_MS } },
      ],
    });
    tokens = t.app.get(TokensService);
    url = await listenTestApp(t);
  });
  afterEach(() => closeSockets());
  afterAll(async () => {
    closeSockets();
    await t.close();
    await db.close();
  });

  /** A live session in its lobby, and its owner's socket. */
  const liveLobby = async () => {
    const exam = await createExamSession(db.prisma, {
      mode: 'live',
      state: 'lobby',
      opensAt: null,
      closesAt: null,
    });
    const owner = await connectSocket(url, tokens.signAccess(exam.teacher));
    return { ...exam, owner };
  };

  const join = async (code: string, name: string): Promise<JoinResponse> => {
    const res = await t.http().post('/api/student/join').send({ code, name }).expect(201);
    return joinResponseSchema.parse(res.body) as JoinResponse;
  };

  const studentSocket = (joined: JoinResponse) => connectSocket(url, joined.accessToken);

  describe('live:watch', () => {
    it('gives the owner a snapshot of the session and everyone who joined', async () => {
      const { session, owner } = await liveLobby();
      const ana = await createParticipant(db.prisma, session.id);
      const ben = await createParticipant(db.prisma, session.id);

      const ack = await emitAck(owner, 'live:watch', { sessionId: session.id });

      if (!ack.ok) throw new Error(`Refused: ${ack.error.code}`);
      const { data } = ack;
      expect(data.session).toMatchObject({
        id: session.id,
        examTitle: 'Data Structures',
        mode: 'live',
        state: 'lobby',
        joinCode: session.joinCode,
        joinUrl: `${TEST_ORIGIN}/j/${session.joinCode}`,
        questionCount: 3,
        timeLimitSec: 1800,
        startedAt: null,
        maxStudents: 150,
      });
      expect(Math.abs(data.serverNow - Date.now())).toBeLessThan(5_000);
      // Neither has a socket: both show as disconnected.
      expect(data.counts).toEqual({
        joined: 2,
        waiting: 0,
        answering: 0,
        submitted: 0,
        disconnected: 2,
        flagged: 0,
      });
      expect(data.roster.map(({ participantId }) => participantId).sort()).toEqual(
        [ana.id, ben.id].sort(),
      );
      expect(data.roster[0]).toMatchObject({ status: 'disconnected', answered: 0, total: 3 });
      // Progress only: no answer key, no answers.
      expect(JSON.stringify(data)).not.toMatch(/"correct"|"accepted"|"response"|"explanation"/);
    });

    it('answers NOT_FOUND to another teacher, who then gets no roster:update', async () => {
      const { session, owner } = await liveLobby();
      const other = await createTeacher(db.prisma, { emailVerifiedAt: new Date() });
      const intruder = await connectSocket(url, tokens.signAccess(other));
      const seen = record(intruder, 'roster:update');
      expect((await emitAck(owner, 'live:watch', { sessionId: session.id })).ok).toBe(true);

      expect(await emitAck(intruder, 'live:watch', { sessionId: session.id })).toEqual(
        refused('NOT_FOUND'),
      );
      await join(session.joinCode, 'Aminata Diallo');
      await waitFor(owner, 'roster:update', () => true, ROSTER_BATCH_MS + MARGIN_MS);
      await sleep(MARGIN_MS);

      expect(seen).toEqual([]);
    });

    it('answers NOT_FOUND for a session that does not exist', async () => {
      const { owner } = await liveLobby();

      expect(
        await emitAck(owner, 'live:watch', { sessionId: '0193b3c4-5d6e-7f80-8a9b-0c1d2e3f4a5c' }),
      ).toEqual(refused('NOT_FOUND'));
    });

    it('refuses a student socket with FORBIDDEN', async () => {
      const { session } = await liveLobby();
      const joined = await join(session.joinCode, 'Aminata Diallo');
      const socket = await studentSocket(joined);

      expect(await emitAck(socket, 'live:watch', { sessionId: session.id })).toEqual(
        refused('FORBIDDEN'),
      );
      expect(await emitAck(socket, 'live:unwatch', { sessionId: session.id })).toEqual(
        refused('FORBIDDEN'),
      );
    });

    it('stops the updates after live:unwatch', async () => {
      const { session, owner } = await liveLobby();
      const seen = record(owner, 'roster:update');
      expect((await emitAck(owner, 'live:watch', { sessionId: session.id })).ok).toBe(true);

      expect(await emitAck(owner, 'live:unwatch', { sessionId: session.id })).toEqual({
        ok: true,
        data: {},
      });
      await join(session.joinCode, 'Aminata Diallo');
      await sleep(ROSTER_BATCH_MS + MARGIN_MS);

      expect(seen).toEqual([]);
    });
  });

  describe('roster:update', () => {
    it('shows a student who joins within a second, as waiting', async () => {
      const { session, owner } = await liveLobby();
      expect((await emitAck(owner, 'live:watch', { sessionId: session.id })).ok).toBe(true);
      const arrived = waitFor(
        owner,
        'roster:update',
        ({ rows }) => rows.length > 0,
        ROSTER_BATCH_MS + MARGIN_MS,
      );

      const joinedAt = Date.now();
      const joined = await join(session.joinCode, 'Aminata Diallo');
      const update = await arrived;

      expect(Date.now() - joinedAt).toBeLessThan(ROSTER_BATCH_MS + MARGIN_MS);
      expect(update.sessionId).toBe(session.id);
      expect(update.rows).toEqual([
        {
          participantId: joined.participant.id,
          name: 'Aminata Diallo',
          joinedAt: expect.any(Number) as number,
          status: 'waiting',
          answered: 0,
          total: 3,
          score: null,
          submittedAt: null,
          flagCount: 0,
          lastFlag: null,
          noFullscreen: false,
        },
      ]);
      expect(update.counts).toMatchObject({ joined: 1, waiting: 1, disconnected: 0 });
    });

    it('shows two students joining from two phones, each within a second', async () => {
      const { session, owner } = await liveLobby();
      expect((await emitAck(owner, 'live:watch', { sessionId: session.id })).ok).toBe(true);
      const has = (id: string) => (payload: Payload<'roster:update'>) =>
        payload.rows.some(({ participantId }) => participantId === id);

      const first = await join(session.joinCode, 'Aminata Diallo');
      await waitFor(owner, 'roster:update', has(first.participant.id), ROSTER_BATCH_MS + MARGIN_MS);
      const phoneA = await studentSocket(first);

      const secondAt = Date.now();
      const second = await join(session.joinCode, 'Kwame Mensah');
      const update = await waitFor(
        owner,
        'roster:update',
        has(second.participant.id),
        ROSTER_BATCH_MS + MARGIN_MS,
      );
      const phoneB = await studentSocket(second);

      expect(Date.now() - secondAt).toBeLessThan(ROSTER_BATCH_MS + MARGIN_MS);
      expect(update.counts).toMatchObject({ joined: 2, waiting: 2 });
      expect(phoneA.connected && phoneB.connected).toBe(true);
    });
  });

  describe('a scheduled exam', () => {
    it('moves a student from waiting to answering to submitted as it happens', async () => {
      const exam = await createExamSession(db.prisma);
      const { id: sessionId, joinCode } = exam.session;
      const owner = await connectSocket(url, tokens.signAccess(exam.teacher));
      const watched = await emitAck(owner, 'live:watch', { sessionId });
      expect(watched).toMatchObject({
        ok: true,
        data: {
          session: { mode: 'scheduled', state: 'open', closesAt: exam.session.closesAt?.getTime() },
          roster: [],
        },
      });
      const seen = (match: (row: Payload<'roster:update'>['rows'][number]) => boolean) =>
        waitFor(owner, 'roster:update', ({ rows }) => rows.some(match), 5_000);

      const waiting = seen(({ status }) => status === 'waiting');
      const ana = await join(joinCode, 'Ana Diop');
      const socket = await studentSocket(ana);
      expect((await waiting).counts).toMatchObject({ joined: 1, waiting: 1 });

      const answering = seen(({ status }) => status === 'answering');
      const headers = { Authorization: `Bearer ${ana.accessToken}` };
      const started = await t.http().post('/api/student/attempt/start').set(headers).expect(201);
      expect((await answering).counts).toMatchObject({ answering: 1, waiting: 0 });

      const progress = seen(({ answered }) => answered === 1);
      const saved = await emitAck(socket, 'answer:save', {
        attemptId: started.body.attempt.id,
        questionId: exam.snapshot.questions[1]?.id,
        response: { value: true },
        clientSeq: 1,
        timeSpentMs: 0,
      });
      expect(saved.ok).toBe(true);
      await progress;

      const submitted = seen(({ status }) => status === 'submitted');
      await t
        .http()
        .post('/api/student/attempt/submit')
        .set(headers)
        .send({ submitKey: randomUUID() })
        .expect(200);
      expect((await submitted).counts).toMatchObject({ submitted: 1, answering: 0 });
    });
  });

  describe('lobby:count', () => {
    it('tells the students in the lobby how many are waiting', async () => {
      const { session } = await liveLobby();
      const ana = await join(session.joinCode, 'Aminata Diallo');
      const kwame = await join(session.joinCode, 'Kwame Mensah');

      const phoneA = await studentSocket(ana);
      const phoneB = await studentSocket(kwame);
      const counts = await Promise.all(
        [phoneA, phoneB].map((socket) =>
          waitFor(socket, 'lobby:count', ({ waiting }) => waiting === 2, 4_000),
        ),
      );

      expect(counts).toEqual([
        { sessionId: session.id, waiting: 2 },
        { sessionId: session.id, waiting: 2 },
      ]);
    });

    it('is not sent to students of a scheduled session', async () => {
      const { session } = await createExamSession(db.prisma);
      const joined = await join(session.joinCode, 'Aminata Diallo');
      const socket = await studentSocket(joined);
      const seen = record(socket, 'lobby:count');

      await sleep(ROSTER_BATCH_MS + MARGIN_MS);

      expect(seen).toEqual([]);
    });
  });

  describe('presence', () => {
    it('shows a student whose socket closed as disconnected after the grace', async () => {
      const { session, owner } = await liveLobby();
      expect((await emitAck(owner, 'live:watch', { sessionId: session.id })).ok).toBe(true);
      const ana = await join(session.joinCode, 'Aminata Diallo');
      const kwame = await join(session.joinCode, 'Kwame Mensah');
      const phoneA = await studentSocket(ana);
      const phoneB = await studentSocket(kwame);
      await waitFor(phoneB, 'lobby:count', ({ waiting }) => waiting === 2, 4_000);

      phoneA.close();
      const update = await waitFor(
        owner,
        'roster:update',
        ({ rows }) =>
          rows.some(
            ({ participantId, status }) =>
              participantId === ana.participant.id && status === 'disconnected',
          ),
        GRACE_MS + ROSTER_BATCH_MS + MARGIN_MS * 2,
      );

      expect(update.counts).toMatchObject({ joined: 2, waiting: 1, disconnected: 1 });
      expect(await waitFor(phoneB, 'lobby:count', ({ waiting }) => waiting === 1, 4_000)).toEqual({
        sessionId: session.id,
        waiting: 1,
      });
      const saved = await db.prisma.participant.findUniqueOrThrow({
        where: { id: ana.participant.id },
      });
      expect(saved.lastSeenAt.getTime()).toBeGreaterThan(saved.joinedAt.getTime());
    });

    it('keeps a student with another socket open connected', async () => {
      const { session, owner } = await liveLobby();
      const ana = await join(session.joinCode, 'Aminata Diallo');
      const tab1 = await studentSocket(ana);
      await studentSocket(ana);

      tab1.close();
      await sleep(GRACE_MS + MARGIN_MS);
      const ack = await emitAck(owner, 'live:watch', { sessionId: session.id });

      if (!ack.ok) throw new Error(`Refused: ${ack.error.code}`);
      expect(ack.data.roster.map(({ status }) => status)).toEqual(['waiting']);
    });
  });
});
