import { HealthService } from './health.service';

describe('HealthService', () => {
  it('reports in-process state', () => {
    const health = new HealthService({ RENDER_GIT_COMMIT: 'abc123' });

    expect(health.status()).toEqual({
      ok: true,
      release: 'abc123',
      uptimeSec: expect.any(Number),
      db: 'unknown',
    });
    expect(Number.isInteger(health.status().uptimeSec)).toBe(true);
  });

  it('is not ok once shutdown starts', () => {
    const health = new HealthService({ RENDER_GIT_COMMIT: 'abc123' });
    health.onModuleDestroy();

    expect(health.status().ok).toBe(false);
    expect(health.readiness().ok).toBe(false);
  });
});
