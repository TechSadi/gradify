import { PostgreSqlContainer, type StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import { runPrisma } from './prismaCli';

declare global {
  var postgresContainer: StartedPostgreSqlContainer | undefined;
}

/** Starts one Postgres for the run and migrates a template that every test file copies. */
export default async function globalSetup(): Promise<void> {
  // The same image as docker-compose.yml.
  const container = await new PostgreSqlContainer('postgres:16-bookworm')
    .withDatabase('template_migrated')
    .start();
  globalThis.postgresContainer = container;

  const url = container.getConnectionUri();
  await runPrisma(['migrate', 'deploy'], url);
  // Test workers inherit it.
  process.env['TEST_TEMPLATE_URL'] = url;
}
