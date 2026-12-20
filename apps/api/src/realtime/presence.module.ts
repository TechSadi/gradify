import { Global, Module } from '@nestjs/common';
import { PRESENCE_OPTIONS, Presence } from './presence';

/** Presence on Prisma only, global so the gateway, the roster and joining share one. */
@Global()
@Module({
  providers: [Presence, { provide: PRESENCE_OPTIONS, useValue: {} }],
  exports: [Presence],
})
export class PresenceModule {}
