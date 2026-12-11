import { execFile } from 'node:child_process';
import { resolve } from 'node:path';
import { promisify } from 'node:util';

const API_ROOT = resolve(__dirname, '../..');
const CLI = resolve(API_ROOT, 'node_modules/prisma/build/index.js');

/** Runs the Prisma command line against `url`. Rejects when it fails. */
export async function runPrisma(args: string[], url: string): Promise<string> {
  const { stdout } = await promisify(execFile)(process.execPath, [CLI, ...args], {
    cwd: API_ROOT,
    env: { ...process.env, DIRECT_DATABASE_URL: url, PRISMA_HIDE_UPDATE_MESSAGE: '1' },
  });
  return stdout;
}
