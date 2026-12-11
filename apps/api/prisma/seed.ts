import 'reflect-metadata';
import { loadEnv } from '../src/config/env';
import { PrismaService } from '../src/prisma/prisma.service';
import { DEMO_EMAIL, seedDemo } from './seed/demo';
import { assertLocalDatabase } from './seed/localOnly';

async function main(): Promise<void> {
  const env = loadEnv();
  assertLocalDatabase(env);

  const prisma = new PrismaService(env);
  try {
    await seedDemo(prisma);
    console.log(`Demo data is ready (teacher: ${DEMO_EMAIL}).`);
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
