import { Logger } from '@nestjs/common';
import { SocketHub } from './socketHub';
import type { AppServer } from './types';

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
