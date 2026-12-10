import { Writable } from 'node:stream';
import { createLogger } from './logger';

function setup() {
  const lines: string[] = [];
  const stream = new Writable({
    write(chunk, _encoding, done) {
      lines.push(String(chunk));
      done();
    },
  });
  const logger = createLogger(
    { NODE_ENV: 'production', LOG_LEVEL: 'info', RENDER_GIT_COMMIT: 'abc123' },
    stream,
  );
  return { logger, lines };
}

describe('createLogger', () => {
  it('puts service, env and release on every line', () => {
    const { logger, lines } = setup();
    logger.info('hello');

    expect(JSON.parse(lines[0] ?? '')).toMatchObject({
      service: 'api',
      env: 'production',
      release: 'abc123',
      msg: 'hello',
    });
  });

  it.each([
    'Authorization',
    'authorization',
    'Cookie',
    'cookie',
    'Set-Cookie',
    'set-cookie',
    'password',
    'currentPassword',
    'newPassword',
    'token',
    'accessToken',
    'refreshToken',
    'code',
    'response',
  ])('redacts %s at every depth', (field) => {
    const { logger, lines } = setup();
    const secret = { [field]: 'hunter2' };
    logger.info(secret);
    logger.info({ a: secret });
    logger.info({ a: { b: secret } });
    logger.info({ a: { b: { c: secret } } });
    logger.info({ list: [secret] });
    logger.info({ a: { list: [secret] } });
    logger.info({ err: Object.assign(new Error('x'), secret) });
    logger.child(secret).info('child');

    expect(lines).toHaveLength(8);
    for (const line of lines) {
      expect(line).not.toContain('hunter2');
      expect(line).toContain('[redacted]');
    }
  });

  it('respects LOG_LEVEL', () => {
    const { logger, lines } = setup();
    logger.debug('quiet');

    expect(lines).toEqual([]);
  });
});
