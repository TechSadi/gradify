import { IMPORT_PAGE_RENDER_TIMEOUT_MS } from '@gradify/shared';
import { type Env, readHostEnv } from '../../config/env';
import { buildRenderCommand, runRenderProcess } from '../../lib/importProcess';

/** One page render for the review screen, as ImportPagesService asks for it. */
export interface PageRenderRun {
  /** The downloaded PDF, inside `tempDir`. */
  inputPath: string;
  /** Where the PNG goes, inside `tempDir`. */
  outPath: string;
  /** 1-based. */
  page: number;
  /** A fresh directory for this render; removed afterwards. */
  tempDir: string;
}

/** Renders the page. Rejects with ImportProcessError. A provider, so tests can swap the process. */
export type PageRenderer = (run: PageRenderRun) => Promise<void>;
export const PAGE_RENDERER = Symbol('PAGE_RENDERER');

/** The python worker's `--render-page`, in the same sandbox as an import run. */
export function pageRendererFactory(env: Env): PageRenderer {
  return ({ inputPath, outPath, page, tempDir }) =>
    runRenderProcess({
      command: buildRenderCommand({
        pythonBin: env.IMPORT_PYTHON_BIN,
        maxMemoryKb: env.IMPORT_MAX_MEMORY_KB,
        inputPath,
        outPath,
        page,
        tempDir,
        platform: process.platform,
        host: readHostEnv(),
      }),
      cwd: tempDir,
      timeoutMs: IMPORT_PAGE_RENDER_TIMEOUT_MS,
    });
}
