import { type ChildProcess, spawn } from 'node:child_process';
import { StringDecoder } from 'node:string_decoder';
import {
  IMPORT_CPU_SECONDS,
  IMPORT_PAGE_RENDER_TIMEOUT_MS,
  IMPORT_STDOUT_LINE_MAX_BYTES,
  IMPORT_STDOUT_MAX_BYTES,
  IMPORT_TIMEOUT_MS,
  type ImportWorkerLine,
  importWorkerLineSchema,
  type ImportWorkerErrorCode,
} from '@gradify/shared';
import { Logger } from '@nestjs/common';
import type { HostEnv } from '../config/env';

/**
 * The import worker in a child process (docs/ARCHITECTURE.md › Import and OCR pipeline, docs/
 * SECURITY.md › File uploads and the import worker): a clean environment, its own temp dir as
 * the working directory, memory and CPU limits through `prlimit` on Linux, a wall-clock timeout
 * and a cap on stdout. Every stdout line is validated before anything reads it.
 */

export type ImportDoneLine = Extract<ImportWorkerLine, { stage: 'done' }>;
/** The drafts found so far; each replaces the one before. Not a progress stage. */
export type ImportPartialLine = Extract<ImportWorkerLine, { stage: 'partial' }>;
export type ImportProgressLine = Exclude<ImportWorkerLine, { stage: 'done' | 'error' | 'partial' }>;

export interface ImportCommand {
  file: string;
  args: string[];
  /** The child's whole environment: nothing is inherited. */
  env: Record<string, string>;
}

/** What every worker command shares: the interpreter, its limits and its sandbox. */
export interface SandboxInput {
  /** IMPORT_PYTHON_BIN: the worker venv's python. */
  pythonBin: string;
  /** IMPORT_MAX_MEMORY_KB: the address-space limit. */
  maxMemoryKb: number;
  inputPath: string;
  /** The run's temp dir: the working directory and TMPDIR. */
  tempDir: string;
  platform: NodeJS.Platform;
  host: HostEnv;
}

export interface BuildImportCommandInput extends SandboxInput {
  /** The OCR pages left this month; 0 reads none. */
  maxOcrPages: number;
}

export interface BuildRenderCommandInput extends SandboxInput {
  /** 1-based. */
  page: number;
  /** Where the PNG goes, inside `tempDir`. */
  outPath: string;
}

const logger = new Logger('ImportProcess');
let warnedNoLimits = false;

/** For tests: the "no limits on this platform" warning is logged once per process. */
export function resetImportWarnings(): void {
  warnedNoLimits = false;
}

export function buildImportCommand(input: BuildImportCommandInput): ImportCommand {
  return sandboxed(input, [
    '--in',
    input.inputPath,
    '--max-ocr-pages',
    String(Math.max(0, Math.floor(input.maxOcrPages))),
  ]);
}

/** One page of a PDF as a PNG for the review screen, in the same sandbox as an import run. */
export function buildRenderCommand(input: BuildRenderCommandInput): ImportCommand {
  if (!Number.isInteger(input.page) || input.page < 1) throw new Error('Pages start at 1');
  return sandboxed(input, [
    '--in',
    input.inputPath,
    '--render-page',
    String(input.page),
    '--out',
    input.outPath,
  ]);
}

function sandboxed(input: SandboxInput, workerArgs: string[]): ImportCommand {
  const worker = [
    input.pythonBin,
    // Isolated mode: no PYTHON* variables, user site-packages or working directory on sys.path.
    '-I',
    '-m',
    'gradify_import',
    ...workerArgs,
  ];

  const env: Record<string, string> = {
    ...(input.host.PATH !== undefined && { PATH: input.host.PATH }),
    LANG: 'C.UTF-8',
    PYTHONUNBUFFERED: '1',
    PYTHONDONTWRITEBYTECODE: '1',
    // Tesseract uses one thread, so one OCR page at a time stays within the memory limit.
    OMP_THREAD_LIMIT: '1',
    TMPDIR: input.tempDir,
    TEMP: input.tempDir,
    TMP: input.tempDir,
  };
  if (input.platform === 'win32' && input.host.SYSTEMROOT !== undefined) {
    env['SYSTEMROOT'] = input.host.SYSTEMROOT;
  }

  if (input.platform === 'linux') {
    return {
      file: 'prlimit',
      args: [`--as=${input.maxMemoryKb * 1024}`, `--cpu=${IMPORT_CPU_SECONDS}`, '--', ...worker],
      env,
    };
  }
  if (!warnedNoLimits) {
    warnedNoLimits = true;
    logger.warn(
      { platform: input.platform },
      'prlimit is Linux only: the import worker runs without memory and CPU limits here',
    );
  }
  const [file = input.pythonBin, ...args] = worker;
  return { file, args, env };
}

export type ImportProcessErrorCode =
  | ImportWorkerErrorCode
  /** A non-zero exit without an error line, or the program could not start. */
  | 'crash'
  | 'timeout'
  | 'output_too_large'
  /** A line that is not JSON or that importWorkerLineSchema refuses, or no done line. */
  | 'invalid_output'
  /** The signal aborted the run (the API is shutting down). */
  | 'aborted';

export class ImportProcessError extends Error {
  constructor(
    readonly code: ImportProcessErrorCode,
    /** The end of the worker's stderr, for the logs only. */
    readonly stderrTail = '',
    options?: { cause?: unknown },
  ) {
    super(`The import worker failed: ${code}`, options);
    this.name = 'ImportProcessError';
  }
}

export interface RunImportOptions {
  command: ImportCommand;
  cwd: string;
  timeoutMs?: number;
  /** The whole run's stdout. */
  stdoutMaxBytes?: number;
  /** One stdout line: what a line in progress may hold in memory. */
  lineMaxBytes?: number;
  signal?: AbortSignal;
  /** Each progress line, in order. Must not throw. */
  onProgress?: (line: ImportProgressLine) => void;
  /** Each partial line, in order; only the latest matters. Must not throw. */
  onPartial?: (line: ImportPartialLine) => void;
}

const STDERR_TAIL_BYTES = 8 * 1024;
/** After the child exits, how long its pipes may take to close before the result is settled. */
const CLOSE_GRACE_MS = 1_000;

interface Spawned {
  child: ChildProcess;
  /** Kills the child and, on POSIX, its whole process group (Tesseract too). */
  kill: () => void;
}

function spawnSandboxed(command: ImportCommand, cwd: string): Spawned {
  // Its own process group on POSIX, so a kill also reaches Tesseract.
  const group = process.platform !== 'win32';
  const child = spawn(command.file, command.args, {
    cwd,
    env: command.env,
    stdio: ['ignore', 'pipe', 'pipe'],
    shell: false,
    windowsHide: true,
    detached: group,
  });
  const kill = () => {
    try {
      if (group && child.pid !== undefined) process.kill(-child.pid, 'SIGKILL');
      else child.kill('SIGKILL');
    } catch {
      child.kill('SIGKILL');
    }
  };
  return { child, kill };
}

/** Resolves with the done line, or rejects with an ImportProcessError. */
export function runImportProcess(options: RunImportOptions): Promise<ImportDoneLine> {
  const {
    command,
    cwd,
    timeoutMs = IMPORT_TIMEOUT_MS,
    stdoutMaxBytes = IMPORT_STDOUT_MAX_BYTES,
    lineMaxBytes = IMPORT_STDOUT_LINE_MAX_BYTES,
    signal,
    onProgress,
    onPartial,
  } = options;
  if (signal?.aborted) return Promise.reject(new ImportProcessError('aborted'));

  return new Promise((resolve, reject) => {
    let spawned: Spawned;
    try {
      spawned = spawnSandboxed(command, cwd);
    } catch (error) {
      reject(new ImportProcessError('crash', '', { cause: error }));
      return;
    }
    const { child } = spawned;

    const decoder = new StringDecoder('utf8');
    let stdoutBytes = 0;
    /** The line being received, in pieces: joined only once its newline arrives. */
    let pieces: string[] = [];
    let pendingLength = 0;
    let stderr = '';
    let done: ImportDoneLine | null = null;
    let workerError: ImportWorkerErrorCode | null = null;
    /** Why we killed it; wins over whatever the exit looks like. */
    let killedFor: ImportProcessErrorCode | null = null;
    let exitCode: number | null = null;
    let settled = false;
    let closeTimer: NodeJS.Timeout | null = null;

    const kill = (reason: ImportProcessErrorCode) => {
      killedFor ??= reason;
      spawned.kill();
    };

    const timer = setTimeout(() => kill('timeout'), timeoutMs);
    timer.unref();
    const onAbort = () => kill('aborted');
    signal?.addEventListener('abort', onAbort, { once: true });

    const takePending = () => {
      const line = pieces.join('');
      pieces = [];
      pendingLength = 0;
      return line;
    };

    const settle = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (closeTimer) clearTimeout(closeTimer);
      signal?.removeEventListener('abort', onAbort);
      child.stdout?.destroy();
      child.stderr?.destroy();
      if (!killedFor) {
        pieces.push(decoder.end());
        const last = takePending();
        if (last.trim()) handleLine(last);
      }
      pieces = [];

      const tail = stderr.slice(-STDERR_TAIL_BYTES);
      if (killedFor) reject(new ImportProcessError(killedFor, tail));
      else if (workerError) reject(new ImportProcessError(workerError, tail));
      else if (exitCode !== 0) reject(new ImportProcessError('crash', tail));
      else if (done) resolve(done);
      else reject(new ImportProcessError('invalid_output', tail));
    };

    const handleLine = (raw: string) => {
      if (!raw.trim()) return;
      let json: unknown;
      try {
        json = JSON.parse(raw);
      } catch {
        kill('invalid_output');
        return;
      }
      const parsed = importWorkerLineSchema.safeParse(json);
      // Nothing may follow the done or error line.
      if (!parsed.success || done || workerError) {
        kill('invalid_output');
        return;
      }
      const line = parsed.data;
      if (line.stage === 'done') done = line;
      else if (line.stage === 'error') workerError = line.code;
      else if (line.stage === 'partial') onPartial?.(line);
      else onProgress?.(line);
    };

    child.stdout?.on('data', (chunk: Buffer) => {
      if (killedFor) return;
      stdoutBytes += chunk.length;
      if (stdoutBytes > stdoutMaxBytes) {
        kill('output_too_large');
        return;
      }
      // Only the new text is searched for a newline, so a long line costs one pass.
      let text = decoder.write(chunk);
      let newline = text.indexOf('\n');
      while (newline !== -1 && !killedFor) {
        pieces.push(text.slice(0, newline));
        handleLine(takePending());
        text = text.slice(newline + 1);
        newline = text.indexOf('\n');
      }
      if (killedFor || !text) return;
      pieces.push(text);
      pendingLength += text.length;
      if (pendingLength > lineMaxBytes) kill('output_too_large');
    });
    child.stderr?.on('data', (chunk: Buffer) => {
      stderr = (stderr + chunk.toString('utf8')).slice(-STDERR_TAIL_BYTES);
    });

    child.once('error', (error) => {
      // The program could not start (or could not be killed): nothing more will come.
      stderr = `${stderr}\n${error.message}`.slice(-STDERR_TAIL_BYTES);
      exitCode ??= -1;
      killedFor ??= 'crash';
      settle();
    });
    child.once('exit', (code) => {
      exitCode = code ?? -1;
      // A grandchild may still hold the pipes open; don't wait on it for long.
      closeTimer = setTimeout(settle, CLOSE_GRACE_MS);
      closeTimer.unref();
    });
    child.once('close', (code) => {
      exitCode ??= code ?? -1;
      settle();
    });
  });
}

export interface RunRenderOptions {
  command: ImportCommand;
  cwd: string;
  timeoutMs?: number;
}

/** A render prints nothing on success; at most an error line on failure. */
const RENDER_STDOUT_MAX_BYTES = 4 * 1024;

/**
 * Runs a page render (`--render-page N --out file`). Resolves on exit 0; rejects with an
 * ImportProcessError: the worker's error code, or crash, timeout or output_too_large. Whether
 * the PNG is there is the caller's to check.
 */
export function runRenderProcess(options: RunRenderOptions): Promise<void> {
  const { command, cwd, timeoutMs = IMPORT_PAGE_RENDER_TIMEOUT_MS } = options;

  return new Promise((resolve, reject) => {
    let spawned: Spawned;
    try {
      spawned = spawnSandboxed(command, cwd);
    } catch (error) {
      reject(new ImportProcessError('crash', '', { cause: error }));
      return;
    }
    const { child } = spawned;
    let stdout = '';
    let stderr = '';
    let killedFor: ImportProcessErrorCode | null = null;
    let exitCode: number | null = null;
    let settled = false;
    let closeTimer: NodeJS.Timeout | null = null;

    const kill = (reason: ImportProcessErrorCode) => {
      killedFor ??= reason;
      spawned.kill();
    };
    const timer = setTimeout(() => kill('timeout'), timeoutMs);
    timer.unref();

    const settle = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (closeTimer) clearTimeout(closeTimer);
      child.stdout?.destroy();
      child.stderr?.destroy();
      const tail = stderr.slice(-STDERR_TAIL_BYTES);
      if (killedFor) reject(new ImportProcessError(killedFor, tail));
      else if (exitCode === 0) resolve();
      else reject(new ImportProcessError(renderErrorCode(stdout), tail));
    };

    child.stdout?.on('data', (chunk: Buffer) => {
      stdout += chunk.toString('utf8');
      if (stdout.length > RENDER_STDOUT_MAX_BYTES) kill('output_too_large');
    });
    child.stderr?.on('data', (chunk: Buffer) => {
      stderr = (stderr + chunk.toString('utf8')).slice(-STDERR_TAIL_BYTES);
    });
    child.once('error', (error) => {
      stderr = `${stderr}\n${error.message}`.slice(-STDERR_TAIL_BYTES);
      killedFor ??= 'crash';
      settle();
    });
    child.once('exit', (code) => {
      exitCode = code ?? -1;
      closeTimer = setTimeout(settle, CLOSE_GRACE_MS);
      closeTimer.unref();
    });
    child.once('close', (code) => {
      exitCode ??= code ?? -1;
      settle();
    });
  });
}

/** The worker's error line, if it printed one; a crash otherwise. */
function renderErrorCode(stdout: string): ImportProcessErrorCode {
  for (const raw of stdout.split('\n')) {
    let json: unknown;
    try {
      json = JSON.parse(raw);
    } catch {
      continue;
    }
    const parsed = importWorkerLineSchema.safeParse(json);
    if (parsed.success && parsed.data.stage === 'error') return parsed.data.code;
  }
  return 'crash';
}
