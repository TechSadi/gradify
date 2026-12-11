import { randomUUID } from 'node:crypto';
import { Client } from 'pg';
import { PrismaService } from '../../src/prisma/prisma.service';

export interface TestDatabase {
  url: string;
  prisma: PrismaService;
  close(): Promise<void>;
}

/** A migrated, empty database of its own, so test files can't affect each other. */
export async function createTestDatabase(): Promise<TestDatabase> {
  const templateUrl = process.env['TEST_TEMPLATE_URL'];
  if (!templateUrl) throw new Error('Run integration tests with pnpm test:int');

  const name = `test_${randomUUID().replaceAll('-', '')}`;
  const template = new URL(templateUrl).pathname.slice(1);
  await runSql(templateUrl, `CREATE DATABASE "${name}" TEMPLATE "${template}"`);

  const url = withDatabase(templateUrl, name);
  const prisma = new PrismaService({ DATABASE_URL: url });
  return { url, prisma, close: () => prisma.$disconnect() };
}

// Postgres can't copy a database that has a connection, so connect to another one.
async function runSql(url: string, sql: string): Promise<void> {
  const client = new Client({ connectionString: withDatabase(url, 'postgres') });
  await client.connect();
  try {
    await client.query(sql);
  } finally {
    await client.end();
  }
}

function withDatabase(url: string, name: string): string {
  const result = new URL(url);
  result.pathname = `/${name}`;
  return result.href;
}
