import type { AttemptsService } from '../../modules/attempts/attempts.service';
import type { DevicesService } from '../../modules/integrity/devices.service';
import { defineHandler, type SocketHandler } from '../handler';
import { participantOf } from './participantOf';

/** Taking the exam (docs/SOCKET-EVENTS.md, Events: taking the exam). */
export function attemptHandlers(
  attempts: AttemptsService,
  devices: Pick<DevicesService, 'check'>,
): SocketHandler[] {
  return [
    defineHandler('attempt:watch', { kinds: ['student'] }, async (payload, context) => {
      const data = await attempts.watch(participantOf(context), payload.attemptId);
      // The socket may have connected before the attempt was created.
      devices.check(context.socket);
      return data;
    }),
    defineHandler('answer:save', { kinds: ['student'] }, (payload, context) =>
      attempts.saveAnswer(participantOf(context), payload),
    ),
  ] as SocketHandler[];
}
