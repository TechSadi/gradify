import { PostgreSqlContainer, type StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import { runPrisma } from './prismaCli';

declare global {
  var postgresContainer: StartedPostgreSqlContainer | undefined;
}

/**
 * Postgres behind an init process. Testcontainers runs pg_isready in the container several times
 * a second. One that times out is orphaned to process 1; if that is Postgres and pg_isready exits
 * with 2, Postgres takes it for a crashed backend and restarts, dropping every connection.
 */
class TestPostgresContainer extends PostgreSqlContainer {
  constructor(image: string) {
    super(image);
    this.hostConfig.Init = true;
  }
}

/** Starts one Postgres for the run and migrates a template that every test file copies. */
export default async function globalSetup(): Promise<void> {
  // The same image as docker-compose.yml.
  const container = await new TestPostgresContainer('postgres:16-bookworm')
    .withDatabase('template_migrated')
    .start();
  globalThis.postgresContainer = container;

  const url = container.getConnectionUri();
  await runPrisma(['migrate', 'deploy'], url);
  // Test workers inherit it.
  process.env['TEST_TEMPLATE_URL'] = url;
}
