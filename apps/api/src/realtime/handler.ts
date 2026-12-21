import {
  type Ack,
  type ClientEventAckData,
  type ClientEventName,
  type ClientEventPayload,
  clientEventSchemas,
  ERROR_MESSAGES,
  type ErrorPayload,
} from '@gradify/shared';
import type { Logger } from '@nestjs/common';
import type { z } from 'zod';
import { AppError } from '../common/errors/appError';
import { reportError } from '../lib/sentry';
import { identityKey, type SocketRateLimiter } from './socketRateLimit';
import type { AppSocket, IdentityKind, SocketIdentity } from './types';

export interface HandlerContext {
  identity: SocketIdentity;
  socket: AppSocket;
}

export interface SocketHandler<E extends ClientEventName = ClientEventName> {
  event: E;
  /** The kinds of identity that may send the event; others get FORBIDDEN. */
  kinds: readonly IdentityKind[];
  run(payload: ClientEventPayload<E>, context: HandlerContext): Promise<ClientEventAckData[E]>;
}

export interface HandlerDeps {
  limiter: Pick<SocketRateLimiter, 'hit'>;
  logger: Pick<Logger, 'error'>;
  /**
   * False once the server is shutting down: the event is dropped without an ack, so the client
   * keeps it and sends it to the next instance.
   */
  accepts?(): boolean;
  /** Told of every running handler, its ack included, so a shutdown can wait for them. */
  track?(running: Promise<void>): void;
}

/**
 * A client event handler. `run` gets a validated payload and checks permissions from the
 * database itself (owner of the session, this participant's attempt).
 */
export function defineHandler<E extends ClientEventName>(
  event: E,
  options: { kinds: readonly IdentityKind[] },
  run: SocketHandler<E>['run'],
): SocketHandler<E> {
  return { event, kinds: options.kinds, run };
}

type AckFn = (response: Ack<unknown>) => void;

/**
 * Registers a handler on a socket behind the pipeline of docs/SOCKET-EVENTS.md, Acks:
 * rate limit → zod → kind of identity → handler → ack. A missing ack callback is tolerated.
 */
export function bindHandler<E extends ClientEventName>(
  socket: AppSocket,
  handler: SocketHandler<E>,
  deps: HandlerDeps,
): void {
  const listener = (...args: unknown[]) => {
    if (deps.accepts?.() === false) return;
    const last = args.at(-1);
    const ack = typeof last === 'function' ? (last as AckFn) : undefined;
    // socket.emit(event, ack) sends no payload: the callback comes first.
    const payload = ack && args.length === 1 ? undefined : args[0];
    const running = handle(socket, handler, payload, deps).then((response) => {
      try {
        ack?.(response);
      } catch {
        // The client went away; nothing to tell it.
      }
    });
    deps.track?.(running);
  };
  // The typed Socket wants one exact listener per event; the pipeline checks the payload itself.
  (socket.on as (event: string, listener: (...args: unknown[]) => void) => void)(
    handler.event,
    listener,
  );
}

async function handle<E extends ClientEventName>(
  socket: AppSocket,
  handler: SocketHandler<E>,
  payload: unknown,
  deps: HandlerDeps,
): Promise<Ack<ClientEventAckData[E]>> {
  const identity = socket.data;
  const who = identityKey(identity);
  try {
    const hit = await deps.limiter.hit(handler.event, who);
    if (!hit.allowed) return failure('RATE_LIMITED');

    const schema = clientEventSchemas[handler.event] as unknown as z.ZodType<ClientEventPayload<E>>;
    const parsed = schema.safeParse(payload);
    if (!parsed.success) return validationFailure(parsed.error);

    if (!handler.kinds.includes(identity.kind)) return failure('FORBIDDEN');

    return { ok: true, data: await handler.run(parsed.data, { identity, socket }) };
  } catch (error) {
    if (error instanceof AppError && error.code !== 'INTERNAL_ERROR') {
      const { code, message, details } = error;
      return { ok: false, error: { code, message, ...(details === undefined ? {} : { details }) } };
    }
    deps.logger.error({ err: error, event: handler.event }, 'Socket handler failed');
    reportError(error, {
      method: 'socket',
      route: handler.event,
      userId: identity.kind === 'teacher' ? identity.userId : who,
    });
    return failure('INTERNAL_ERROR');
  }
}

function failure(code: ErrorPayload['code']): { ok: false; error: ErrorPayload } {
  return { ok: false, error: { code, message: ERROR_MESSAGES[code] } };
}

/** The message names the first problem, such as "attemptId: Invalid UUID". */
function validationFailure(error: z.ZodError): { ok: false; error: ErrorPayload } {
  const [issue] = error.issues;
  if (!issue) return failure('VALIDATION_ERROR');
  const path = issue.path.join('.');
  return {
    ok: false,
    error: {
      code: 'VALIDATION_ERROR',
      message: path ? `${path}: ${issue.message}` : issue.message,
    },
  };
}
