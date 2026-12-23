import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { Logger } from '@nestjs/common';
import { readHostEnv } from '../config/env';
import {
  buildImportCommand,
  type BuildImportCommandInput,
  buildRenderCommand,
  type ImportCommand,
  type ImportPartialLine,
  ImportProcessError,
  type ImportProgressLine,
  resetImportWarnings,
  runImportProcess,
  runRenderProcess,
} from './importProcess';

const FAKE_WORKER = resolve(__dirname, '../../test/fixtures/worker/fakeWorker.mjs');

const ALLOWED_ENV = [
  'PATH',
  'LANG',
  'PYTHONUNBUFFERED',
  'PYTHONDONTWRITEBYTECODE',
  'OMP_THREAD_LIMIT',
  'TMPDIR',
  'TEMP',
  'TMP',
  'SYSTEMROOT',
];

const LIBUV_WINDOWS_VARS = [
  'HOMEDRIVE',
  'HOMEPATH',
  'LOGONSERVER',
  'SYSTEMDRIVE',
  'USERDOMAIN',
  'USERNAME',
  'USERPROFILE',
  'WINDIR',
];

const input = (change: Partial<BuildImportCommandInput> = {}): BuildImportCommandInput => ({
  pythonBin: '/opt/venv/bin/python',
  maxMemoryKb: 300_000,
  inputPath: '/tmp/job/original.pdf',
  maxOcrPages: 7,
  tempDir: '/tmp/job',
  platform: 'linux',
  host: { PATH: '/usr/local/bin:/usr/bin:/bin' },
  ...change,
});

describe('buildImportCommand', () => {
  beforeEach(() => resetImportWarnings());
  afterEach(() => jest.restoreAllMocks());

  it('wraps the worker in prlimit on Linux, with memory and CPU limits', () => {
    const command = buildImportCommand(input());

    expect(command.file).toBe('prlimit');
    expect(command.args).toEqual([
      `--as=${300_000 * 1024}`,
      '--cpu=240',
      '--',
      '/opt/venv/bin/python',
      '-I',
      '-m',
      'gradify_import',
      '--in',
      '/tmp/job/original.pdf',
      '--max-ocr-pages',
      '7',
    ]);
  });

  it('passes the OCR pages left, even when none are left', () => {
    expect(buildImportCommand(input({ maxOcrPages: 0 })).args.slice(-2)).toEqual([
      '--max-ocr-pages',
      '0',
    ]);
  });

  it('runs python directly on Windows, warning once that there are no limits', () => {
    const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    const windows = input({
      platform: 'win32',
      pythonBin: 'C:\\venv\\Scripts\\python.exe',
      inputPath: 'C:\\Temp\\job\\original.pdf',
      tempDir: 'C:\\Temp\\job',
      host: { PATH: 'C:\\Windows;C:\\Tesseract', SYSTEMROOT: 'C:\\Windows' },
    });

    const command = buildImportCommand(windows);
    buildImportCommand(windows);

    expect(command.file).toBe('C:\\venv\\Scripts\\python.exe');
    expect(command.args).toEqual([
      '-I',
      '-m',
      'gradify_import',
      '--in',
      'C:\\Temp\\job\\original.pdf',
      '--max-ocr-pages',
      '7',
    ]);
    expect(command.env['SYSTEMROOT']).toBe('C:\\Windows');
    expect(command.env['PATH']).toBe('C:\\Windows;C:\\Tesseract');
    expect(warn).toHaveBeenCalledTimes(1);
  });

  it('gives the child only an allow-listed environment, with no secrets', () => {
    const host = {
      PATH: '/usr/bin',
      SYSTEMROOT: 'C:\\Windows',
      DATABASE_URL: 'postgresql://user:secret@db/gradify',
      S3_SECRET_ACCESS_KEY: 'secret',
      JWT_SECRET: 'secret',
    };

    const linux = buildImportCommand(input({ host }));

    expect(linux.env).toEqual({
      PATH: '/usr/bin',
      LANG: 'C.UTF-8',
      PYTHONUNBUFFERED: '1',
      PYTHONDONTWRITEBYTECODE: '1',
      OMP_THREAD_LIMIT: '1',
      TMPDIR: '/tmp/job',
      TEMP: '/tmp/job',
      TMP: '/tmp/job',
    });
    jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    const windows = buildImportCommand(input({ host, platform: 'win32' }));
    expect(Object.keys(windows.env).sort()).toEqual(
      [...Object.keys(linux.env), 'SYSTEMROOT'].sort(),
    );
    expect(JSON.stringify([linux, windows])).not.toContain('secret');
  });

  it('leaves PATH out when the host has none', () => {
    expect(buildImportCommand(input({ host: {} })).env).not.toHaveProperty('PATH');
  });
});

describe('buildRenderCommand', () => {
  beforeEach(() => resetImportWarnings());
  afterEach(() => jest.restoreAllMocks());

  const render = (change: Partial<BuildImportCommandInput> = {}) => {
    const { maxOcrPages: _unused, ...sandbox } = input(change);
    return { ...sandbox, page: 3, outPath: '/tmp/job/page.png' };
  };

  it('renders one page in the same sandbox as an import run', () => {
    const command = buildRenderCommand(render());

    expect(command.file).toBe('prlimit');
    expect(command.args).toEqual([
      `--as=${300_000 * 1024}`,
      '--cpu=240',
      '--',
      '/opt/venv/bin/python',
      '-I',
      '-m',
      'gradify_import',
      '--in',
      '/tmp/job/original.pdf',
      '--render-page',
      '3',
      '--out',
      '/tmp/job/page.png',
    ]);
    expect(command.env).toEqual(buildImportCommand(input()).env);
  });

  it('gives the child no secrets on any platform', () => {
    jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    const host = {
      PATH: '/usr/bin',
      DATABASE_URL: 'postgresql://u:secret@db/x',
      JWT_SECRET: 'secret',
    };

    const commands = [
      buildRenderCommand(render({ host })),
      buildRenderCommand(render({ host, platform: 'win32' })),
    ];

    expect(JSON.stringify(commands)).not.toContain('secret');
    expect(commands[1]?.args.slice(0, 3)).toEqual(['-I', '-m', 'gradify_import']);
  });

  it.each([0, -1, 1.5])('refuses page %s', (page) => {
    expect(() => buildRenderCommand({ ...render(), page })).toThrow('Pages start at 1');
  });
});

describe('runImportProcess', () => {
  let dir: string;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'gradify-import-spec-'));
    jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
  });
  afterEach(async () => {
    jest.restoreAllMocks();
    await rm(dir, { recursive: true, force: true });
  });

  /** The fake worker under node, with the environment the real command would get. */
  const fake = (...args: string[]): ImportCommand => {
    const real = buildImportCommand({
      pythonBin: 'python',
      maxMemoryKb: 300_000,
      inputPath: join(dir, 'original.pdf'),
      maxOcrPages: 5,
      tempDir: dir,
      platform: process.platform,
      host: readHostEnv(),
    });
    return { file: process.execPath, args: [FAKE_WORKER, ...args], env: real.env };
  };

  const run = (command: ImportCommand, options: Partial<Parameters<typeof runImportProcess>[0]>) =>
    runImportProcess({ command, cwd: dir, timeoutMs: 10_000, ...options });

  const failure = async (promise: Promise<unknown>): Promise<ImportProcessError> => {
    const error: unknown = await promise.then(
      () => new Error('resolved'),
      (rejection: unknown) => rejection,
    );
    expect(error).toBeInstanceOf(ImportProcessError);
    return error as ImportProcessError;
  };

  it('resolves with the done line and passes every progress line on', async () => {
    const progress: ImportProgressLine[] = [];

    const done = await run(fake('done'), { onProgress: (line) => progress.push(line) });

    expect(progress).toEqual([
      { stage: 'reading', progress: 5, page: 1, pageCount: 2 },
      { stage: 'ocr', progress: 10, page: 2, pageCount: 2 },
      { stage: 'finding_questions', progress: 70 },
      { stage: 'matching_key', progress: 90 },
    ]);
    expect(done).toMatchObject({ stage: 'done', pageCount: 2, ocrPages: [2] });
    expect(done.drafts).toHaveLength(1);
  });

  it('passes partial lines to onPartial, never to onProgress', async () => {
    const progress: ImportProgressLine[] = [];
    const partials: ImportPartialLine[] = [];

    const done = await run(fake('partial'), {
      onProgress: (line) => progress.push(line),
      onPartial: (line) => partials.push(line),
    });

    expect(progress.map(({ stage }) => stage)).toEqual(['reading', 'ocr']);
    expect(partials).toHaveLength(2);
    expect(partials[0]).toEqual({
      stage: 'partial',
      drafts: [],
      pageSizes: [
        [612, 792],
        [612, 792],
      ],
    });
    expect(partials[1]?.drafts).toHaveLength(1);
    expect(done.pageSizes).toEqual([
      [612, 792],
      [612, 792],
    ]);
  });

  it('still hands over the partial lines of a run that crashes', async () => {
    const partials: ImportPartialLine[] = [];

    const error = await failure(
      run(fake('partial-then-crash'), { onPartial: (line) => partials.push(line) }),
    );

    expect(error.code).toBe('crash');
    expect(partials.at(-1)?.drafts).toHaveLength(1);
  });

  it('kills the worker when one line passes the line cap', async () => {
    const error = await failure(run(fake('long-line'), { lineMaxBytes: 100_000 }));

    expect(error.code).toBe('output_too_large');
  });

  it('runs in the job’s temp dir with the allow-listed environment only', async () => {
    await run(fake('probe'), {});

    const probe = JSON.parse(await readFile(join(dir, 'probe.json'), 'utf8')) as {
      env: Record<string, string>;
    };
    // On Windows, libuv copies these from the parent into every child's environment; none is
    // a secret (libuv src/win/process.c, required_vars).
    const allowed =
      process.platform === 'win32' ? [...ALLOWED_ENV, ...LIBUV_WINDOWS_VARS] : ALLOWED_ENV;
    for (const name of Object.keys(probe.env)) {
      expect(allowed).toContain(name.toUpperCase());
    }
    expect(probe.env['TMPDIR']).toBe(dir);
    expect(Object.keys(probe.env)).not.toContain('DATABASE_URL');
  });

  it.each(['unreadable', 'empty', 'too_large'] as const)(
    'rejects with the worker’s %s error',
    async (code) => {
      const error = await failure(run(fake('error', code), {}));

      expect(error.code).toBe(code);
    },
  );

  it('calls a non-zero exit without an error line a crash, keeping stderr for the logs', async () => {
    const error = await failure(run(fake('crash'), {}));

    expect(error.code).toBe('crash');
    expect(error.stderrTail).toContain('Traceback: something broke');
  });

  it('calls a done line followed by a non-zero exit a crash', async () => {
    expect((await failure(run(fake('done-then-crash'), {}))).code).toBe('crash');
  });

  it('refuses a clean exit without a done line', async () => {
    expect((await failure(run(fake('exit-without-done'), {}))).code).toBe('invalid_output');
  });

  it('calls a binary that cannot start a crash', async () => {
    const command = { ...fake('done'), file: join(dir, 'no-such-python') };

    expect((await failure(run(command, {}))).code).toBe('crash');
  });

  it('kills the worker at the wall-clock timeout', async () => {
    const started = Date.now();

    const error = await failure(run(fake('hang'), { timeoutMs: 500 }));

    expect(error.code).toBe('timeout');
    expect(Date.now() - started).toBeLessThan(5_000);
  });

  it('kills the worker when stdout passes the cap', async () => {
    const error = await failure(run(fake('flood'), { stdoutMaxBytes: 200_000 }));

    expect(error.code).toBe('output_too_large');
  });

  it.each([
    ['a line the schema refuses', 'invalid'],
    ['a line that is not JSON', 'not-json'],
  ])('kills the worker on %s', async (_name, mode) => {
    const error = await failure(run(fake(mode), {}));

    expect(error.code).toBe('invalid_output');
  });

  it('kills the worker when the signal aborts', async () => {
    const controller = new AbortController();
    const progress = jest.fn(() => controller.abort());

    const error = await failure(
      run(fake('hang'), { signal: controller.signal, onProgress: progress }),
    );

    expect(error.code).toBe('aborted');
    expect(progress).toHaveBeenCalledTimes(1);
  });

  it('does not start when the signal has already aborted', async () => {
    const controller = new AbortController();
    controller.abort();

    const error = await failure(run(fake('probe'), { signal: controller.signal }));

    expect(error.code).toBe('aborted');
    await expect(readFile(join(dir, 'probe.json'))).rejects.toThrow();
  });

  it('keeps only the last 8 KB of stderr', async () => {
    const error = await failure(run(fake('stderr-flood'), {}));

    expect(error.code).toBe('crash');
    expect(error.stderrTail.length).toBe(8 * 1024);
    expect(error.stderrTail.endsWith('THE END')).toBe(true);
  });
});

describe('runRenderProcess', () => {
  let dir: string;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'gradify-render-spec-'));
  });
  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  const fakeRender = (page: number, mode = 'render'): ImportCommand => ({
    file: process.execPath,
    args: [
      FAKE_WORKER,
      mode,
      '--in',
      join(dir, 'original.pdf'),
      '--render-page',
      String(page),
      '--out',
      join(dir, 'page.png'),
    ],
    env: {
      ...(readHostEnv().PATH !== undefined && { PATH: readHostEnv().PATH ?? '' }),
      TMPDIR: dir,
    },
  });

  it('resolves once the page is written', async () => {
    await runRenderProcess({ command: fakeRender(2), cwd: dir });

    const png = await readFile(join(dir, 'page.png'));
    expect(png.subarray(1, 4).toString('latin1')).toBe('PNG');
  });

  it('rejects with the worker’s error code', async () => {
    const error: unknown = await runRenderProcess({ command: fakeRender(9), cwd: dir }).catch(
      (rejection: unknown) => rejection,
    );

    expect(error).toBeInstanceOf(ImportProcessError);
    expect((error as ImportProcessError).code).toBe('unreadable');
  });

  it('kills a render that runs past its timeout', async () => {
    const error: unknown = await runRenderProcess({
      command: fakeRender(1, 'render-hang'),
      cwd: dir,
      timeoutMs: 300,
    }).catch((rejection: unknown) => rejection);

    expect((error as ImportProcessError).code).toBe('timeout');
  });
});
