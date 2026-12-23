import {
  IMPORT_STDOUT_LINE_MAX_BYTES,
  IMPORT_STDOUT_MAX_BYTES,
  IMPORT_TIMEOUT_MS,
} from '@gradify/shared';
import { Module } from '@nestjs/common';
import { ENV, type Env, readHostEnv } from '../../config/env';
import { buildImportCommand, runImportProcess } from '../../lib/importProcess';
import { StorageModule } from '../../lib/storage/storage.module';
import { EmailModule } from '../email/email.module';
import { LimitsModule } from '../limits/limits.module';
import { JOB_QUEUE } from './jobQueue';
import {
  IMPORT_PROCESS,
  type ImportProcessRunner,
  JOB_RUNNER_OPTIONS,
  JobRunner,
} from './jobRunner';

/** The python worker in its sandbox (lib/importProcess.ts). */
function importProcessFactory(env: Env): ImportProcessRunner {
  return ({ inputPath, tempDir, maxOcrPages, signal, onProgress, onPartial }) =>
    runImportProcess({
      command: buildImportCommand({
        pythonBin: env.IMPORT_PYTHON_BIN,
        maxMemoryKb: env.IMPORT_MAX_MEMORY_KB,
        inputPath,
        maxOcrPages,
        tempDir,
        platform: process.platform,
        host: readHostEnv(),
      }),
      cwd: tempDir,
      timeoutMs: IMPORT_TIMEOUT_MS,
      stdoutMaxBytes: IMPORT_STDOUT_MAX_BYTES,
      lineMaxBytes: IMPORT_STDOUT_LINE_MAX_BYTES,
      signal,
      onProgress,
      onPartial,
    });
}

@Module({
  imports: [StorageModule, LimitsModule, EmailModule],
  providers: [
    JobRunner,
    { provide: JOB_QUEUE, useExisting: JobRunner },
    { provide: IMPORT_PROCESS, useFactory: importProcessFactory, inject: [ENV] },
    { provide: JOB_RUNNER_OPTIONS, useValue: {} },
  ],
  exports: [JOB_QUEUE, JobRunner],
})
export class JobsModule {}
