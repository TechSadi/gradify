import type { PinoLogger } from 'nestjs-pino';
import { EmailService } from './email.service';
import { EmailSendError, type EmailTransport, type OutgoingEmail } from './email.transport';

const ENV = {
  APP_NAME: 'Test App',
  APP_URL: 'https://app.example.com',
  EMAIL_FROM: 'no-reply@example.com',
};
const MESSAGE = { to: 'a.ndiaye@example.edu', userId: 'user-1', code: '042917' };
const RESET_TOKEN = 'A'.repeat(43);
const RESET = { to: 'a.ndiaye@example.edu', userId: 'user-1', token: RESET_TOKEN };

function fakeLogger() {
  return { setContext: jest.fn(), error: jest.fn(), warn: jest.fn() };
}

/** Fails with each error in turn, then succeeds. */
function flakyTransport(...failures: Error[]) {
  const sent: OutgoingEmail[] = [];
  const transport: EmailTransport & { calls: number } = {
    calls: 0,
    async send(email) {
      transport.calls++;
      const failure = failures.shift();
      if (failure) throw failure;
      sent.push(email);
    },
  };
  return { transport, sent };
}

function service(transport: EmailTransport, logger = fakeLogger(), delays = [0, 0, 0]) {
  return new EmailService(transport, ENV, logger as unknown as PinoLogger, delays);
}

const temporary = () => new EmailSendError('busy', { retryable: true });

describe('EmailService', () => {
  it('sends the verification email from EMAIL_FROM', async () => {
    const { transport, sent } = flakyTransport();

    await service(transport).sendVerificationCode(MESSAGE);

    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({
      from: 'no-reply@example.com',
      to: 'a.ndiaye@example.edu',
      subject: '042917 is your Test App verification code',
    });
    expect(sent[0]!.text).toContain('042917');
    expect(sent[0]!.html).toContain('042917');
  });

  it('retries a temporary failure up to 3 times', async () => {
    const { transport, sent } = flakyTransport(temporary(), temporary(), temporary());

    await service(transport).sendVerificationCode(MESSAGE);

    expect(transport.calls).toBe(4);
    expect(sent).toHaveLength(1);
  });

  it('waits longer before each retry', async () => {
    jest.useFakeTimers();
    try {
      const { transport } = flakyTransport(temporary(), temporary(), temporary());
      const done = service(transport, fakeLogger(), [1_000, 2_000, 4_000]).sendVerificationCode(
        MESSAGE,
      );

      await jest.advanceTimersByTimeAsync(999);
      expect(transport.calls).toBe(1);
      await jest.advanceTimersByTimeAsync(1);
      expect(transport.calls).toBe(2);
      await jest.advanceTimersByTimeAsync(2_000);
      expect(transport.calls).toBe(3);
      await jest.advanceTimersByTimeAsync(4_000);
      expect(transport.calls).toBe(4);
      await done;
    } finally {
      jest.useRealTimers();
    }
  });

  it('gives up after 3 retries and logs, without throwing or leaking the code', async () => {
    const logger = fakeLogger();
    const { transport } = flakyTransport(temporary(), temporary(), temporary(), temporary());

    await expect(service(transport, logger).sendVerificationCode(MESSAGE)).resolves.toBeUndefined();

    expect(transport.calls).toBe(4);
    expect(logger.error).toHaveBeenCalledTimes(1);
    const logged = JSON.stringify(logger.error.mock.calls);
    expect(logged).toContain('user-1');
    expect(logged).toContain('verify-email');
    expect(logged).not.toContain('042917');
    expect(logged).not.toContain('a.ndiaye@example.edu');
  });

  it('does not retry a permanent failure', async () => {
    const logger = fakeLogger();
    const { transport } = flakyTransport(new EmailSendError('rejected', { retryable: false }));

    await service(transport, logger).sendVerificationCode(MESSAGE);

    expect(transport.calls).toBe(1);
    expect(logger.error).toHaveBeenCalledTimes(1);
  });

  it('treats an unexpected error as temporary', async () => {
    const { transport, sent } = flakyTransport(new Error('socket hang up'));

    await service(transport).sendVerificationCode(MESSAGE);

    expect(transport.calls).toBe(2);
    expect(sent).toHaveLength(1);
  });

  it('sends the reset email with a link to APP_URL, the token in the fragment', async () => {
    const { transport, sent } = flakyTransport();

    await service(transport).sendPasswordReset(RESET);

    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({
      from: 'no-reply@example.com',
      to: 'a.ndiaye@example.edu',
      subject: 'Reset your Test App password',
    });
    expect(sent[0]!.text).toContain(`https://app.example.com/reset-password#token=${RESET_TOKEN}`);
  });

  it('never logs the reset token or the address', async () => {
    const logger = fakeLogger();
    const { transport } = flakyTransport(new EmailSendError('rejected', { retryable: false }));

    await service(transport, logger).sendPasswordReset(RESET);

    const logged = JSON.stringify(logger.error.mock.calls);
    expect(logged).toContain('reset-password');
    expect(logged).not.toContain(RESET_TOKEN);
    expect(logged).not.toContain('a.ndiaye@example.edu');
  });

  it('sends the import-finished email with a link to the import, logging only template and user', async () => {
    const { transport, sent } = flakyTransport(temporary(), temporary(), temporary(), temporary());
    const logger = fakeLogger();
    const input = {
      to: 'a.ndiaye@example.edu',
      userId: 'user-1',
      outcome: 'ready' as const,
      questionCount: 3,
      fileName: 'Secret paper.pdf',
      examTitle: 'Biology',
      examId: 'exam-1',
      jobId: 'job-1',
    };

    await service(transport, logger).sendImportFinished(input);
    expect(sent).toHaveLength(0);
    expect(JSON.stringify(logger.error.mock.calls)).not.toMatch(/Secret|ndiaye|Biology/);
    expect(logger.error.mock.calls[0]?.[0]).toMatchObject({
      template: 'import-finished',
      userId: 'user-1',
    });

    const ok = flakyTransport();
    await service(ok.transport).sendImportFinished(input);
    expect(ok.sent[0]).toMatchObject({
      from: 'no-reply@example.com',
      to: 'a.ndiaye@example.edu',
      subject: 'Your questions are ready to review',
    });
    expect(ok.sent[0]?.text).toContain('https://app.example.com/exams/exam-1/import/job-1');
  });

  it('sends the results-ready email with a link to the results, the session id encoded', async () => {
    const { transport, sent } = flakyTransport();

    await service(transport).sendResultsReady({
      to: 'a.ndiaye@example.edu',
      userId: 'user-1',
      examTitle: 'Biology',
      sessionId: 'session/1',
    });

    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({
      from: 'no-reply@example.com',
      to: 'a.ndiaye@example.edu',
      subject: 'Your results are ready',
    });
    expect(sent[0]?.text).toContain('Biology has closed.');
    expect(sent[0]?.text).toContain('https://app.example.com/sessions/session%2F1/results');
  });

  it('logs only the template and user when the results-ready email fails', async () => {
    const logger = fakeLogger();
    const { transport } = flakyTransport(new EmailSendError('rejected', { retryable: false }));

    await service(transport, logger).sendResultsReady({
      to: 'a.ndiaye@example.edu',
      userId: 'user-1',
      examTitle: 'Biology',
      sessionId: 'session-1',
    });

    expect(logger.error.mock.calls[0]?.[0]).toMatchObject({
      template: 'results-ready',
      userId: 'user-1',
    });
    expect(JSON.stringify(logger.error.mock.calls)).not.toMatch(/ndiaye|Biology|session-1/);
  });
});
