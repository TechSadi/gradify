import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { loadEnv } from '../src/config/env';
import { assertLocalDatabase } from './seed/localOnly';

// Deletes everything in the local database and applies every migration again.
// `pnpm db:reset` seeds it afterwards.
try {
  assertLocalDatabase(loadEnv());
  const cli = createRequire(__filename).resolve('prisma/build/index.js');
  const { status } = spawnSync(process.execPath, [cli, 'migrate', 'reset', '--force'], {
    stdio: 'inherit',
  });
  process.exitCode = status ?? 1;
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
}
