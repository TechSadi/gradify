import type { IntegrityService } from '../../modules/integrity/integrity.service';
import { defineHandler, type SocketHandler } from '../handler';
import { participantOf } from './participantOf';

/** Monitoring (docs/SOCKET-EVENTS.md, Events: taking the exam). */
export function integrityHandlers(integrity: IntegrityService): SocketHandler[] {
  return [
    defineHandler('integrity:event', { kinds: ['student'] }, (payload, context) =>
      integrity.record(participantOf(context), payload),
    ),
  ] as SocketHandler[];
}
