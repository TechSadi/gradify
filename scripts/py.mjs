// Runs a Python module with the import worker's own venv, so it needs no activation.
// Usage: node scripts/py.mjs <module> [arguments]
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const workerDir = fileURLToPath(new URL('../workers/import/', import.meta.url));
const venvPython = process.platform === 'win32' ? 'Scripts/python.exe' : 'bin/python';
const python = `${workerDir}.venv/${venvPython}`;

if (!existsSync(python)) {
  console.error(
    'The Python environment is missing. Create it first (see README, "Import worker (Python)").',
  );
  process.exit(1);
}

const { status, error } = spawnSync(python, ['-m', ...process.argv.slice(2)], {
  cwd: workerDir,
  stdio: 'inherit',
});
if (error) console.error(error.message);
process.exit(status ?? 1);
