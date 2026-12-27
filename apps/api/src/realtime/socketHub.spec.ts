import { Logger } from '@nestjs/common';
import { SocketHub } from './socketHub';
import type { AppServer, AppSocket } from './types';

describe('SocketHub.disconnectTeacher', () => {
  let disconnectSockets: jest.Mock;
  let inRoom: jest.Mock;
  let io: AppServer;
  let logError: jest.SpyInstance;

  beforeEach(() => {
    disconnectSockets = jest.fn();
    inRoom = jest.fn(() => ({ disconnectSockets }));
    io = { in: inRoom } as unknown as AppServer;
    logError = jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
  });
  afterEach(() => logError.mockRestore());

  it('closes every connection of that teacher, and no one else’s', () => {
    const hub = new SocketHub();
    hub.attach(io);

    hub.disconnectTeacher('t1');

    expect(inRoom.mock.calls).toEqual([['teacher:t1']]);
    expect(disconnectSockets.mock.calls).toEqual([[true]]);
  });

  it('does nothing before the server starts and after it closes', () => {
    const hub = new SocketHub();
    hub.disconnectTeacher('t1');
    hub.attach(io);
    hub.detach();
    hub.disconnectTeacher('t1');

    expect(inRoom).not.toHaveBeenCalled();
  });

  it('logs a failure instead of throwing, so the request that ended the sessions succeeds', () => {
    const hub = new SocketHub();
    hub.attach(io);
    disconnectSockets.mockImplementation(() => {
      throw new Error('adapter closed');
    });

    expect(() => hub.disconnectTeacher('t1')).not.toThrow();
    expect(logError).toHaveBeenCalledWith(
      expect.objectContaining({ userId: 't1' }),
      'Closing the teacher’s sockets failed',
    );
  });
});

describe('SocketHub.replaceOlderSockets', () => {
  const STUDENT = { kind: 'student', participantId: 'p1', sessionId: 's1' } as const;

  /** A hub whose room p1 holds the sockets, connected in this order unless `connect` is false. */
  function setUp(names: string[], { connect = true } = {}) {
    const log: string[] = [];
    const sockets = new Map<string, AppSocket>();
    for (const id of names) {
      const socket = {
        id,
        data: STUDENT,
        connected: true,
        emit: (event: string) => log.push(`${id} ${event}`),
        disconnect: () => {
          log.push(`${id} closed`);
          Object.assign(socket, { connected: false });
          sockets.delete(id);
        },
      };
      sockets.set(id, socket as unknown as AppSocket);
    }
    const all = [...sockets.values()];
    const hub = new SocketHub();
    const adapter = { rooms: { get: () => new Set(sockets.keys()) } };
    hub.attach({ of: () => ({ sockets, adapter }) } as unknown as AppServer);
    if (connect) for (const socket of all) hub.connected(socket);
    const socketOf = (id: string) => {
      const socket = all.find((candidate) => candidate.id === id);
      if (!socket) throw new Error(`No socket ${id}`);
      return socket;
    };
    return { hub, log, sockets, socketOf };
  }

  it('tells the earlier sockets, then closes them, and leaves later ones', () => {
    const { hub, log, socketOf } = setUp(['a', 'b', 'c']);

    hub.replaceOlderSockets(socketOf('b'));

    expect(log).toEqual(['a participant:replaced', 'a closed']);
  });

  it('leaves exactly the newest, whichever check runs first', () => {
    for (const checks of [
      ['a', 'b', 'c'],
      ['c', 'b', 'a'],
      ['b', 'c', 'a'],
    ]) {
      const { hub, sockets, socketOf } = setUp(['a', 'b', 'c']);
      for (const id of checks) hub.replaceOlderSockets(socketOf(id));
      expect([...sockets.keys()]).toEqual(['c']);
    }
  });

  it('closes nothing for a socket that has gone or is still connecting', () => {
    const { hub, log, socketOf } = setUp(['a', 'b']);
    Object.assign(socketOf('b'), { connected: false });
    hub.replaceOlderSockets(socketOf('b'));
    expect(log).toEqual([]);

    const connecting = setUp(['a', 'b'], { connect: false });
    connecting.hub.connected(connecting.socketOf('b'));
    connecting.hub.replaceOlderSockets(connecting.socketOf('b'));
    expect(connecting.log).toEqual([]);
  });
});
