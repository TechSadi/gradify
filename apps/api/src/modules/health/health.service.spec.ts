import { HealthService } from './health.service';

function setup(...answers: boolean[]) {
  const ping = jest.fn<Promise<boolean>, []>();
  for (const answer of answers) ping.mockResolvedValueOnce(answer);
  return { ping, health: new HealthService({ RENDER_GIT_COMMIT: 'abc123' }, { ping }) };
}

describe('HealthService', () => {
  it('reports in-process state without asking the database', () => {
    const { health, ping } = setup();

    expect(health.status()).toEqual({
      ok: true,
      release: 'abc123',
      uptimeSec: expect.any(Number),
      db: 'unknown',
    });
    expect(Number.isInteger(health.status().uptimeSec)).toBe(true);
    expect(ping).not.toHaveBeenCalled();
  });

  it('is ready when the database answers, and remembers it', async () => {
    const { health, ping } = setup(true);

    expect(await health.readiness()).toMatchObject({ ok: true, db: 'up' });
    expect(health.status()).toMatchObject({ ok: true, db: 'up' });
    expect(ping).toHaveBeenCalledTimes(1);
  });

  it('is not ready when the database is down, but the process stays healthy', async () => {
    const { health } = setup(false);

    expect(await health.readiness()).toMatchObject({ ok: false, db: 'down' });
    // Render restarts the service when this is not ok, which would not fix the database.
    expect(health.status()).toMatchObject({ ok: true, db: 'down' });
  });

  it('recovers when the database comes back', async () => {
    const { health } = setup(false, true);
    await health.readiness();

    expect(await health.readiness()).toMatchObject({ ok: true, db: 'up' });
  });

  it('is not ok once shutdown starts, and leaves the database alone', async () => {
    const { health, ping } = setup();
    health.onModuleDestroy();

    expect(health.status().ok).toBe(false);
    expect((await health.readiness()).ok).toBe(false);
    expect(ping).not.toHaveBeenCalled();
  });
});
