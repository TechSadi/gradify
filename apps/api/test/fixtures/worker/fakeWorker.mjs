// A stand-in for `python -m gradify_import`, run with node by lib/importProcess.spec.ts.
// Usage: node fakeWorker.mjs <mode> [arg]
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';

const mode = process.argv[2];
const print = (line) => process.stdout.write(`${JSON.stringify(line)}\n`);
const done = {
  stage: 'done',
  pageCount: 2,
  scannedPages: [2],
  ocrPages: [2],
  skippedPages: [],
  drafts: [
    {
      position: 1,
      page: 1,
      bbox: null,
      rawText: '1. True or false: water is wet.',
      stem: 'Water is wet.',
      confidence: 0.7,
      flags: ['no_answer'],
      proposedType: 'true_false',
      options: [true, false],
      proposedCorrect: null,
    },
  ],
};
const forever = () => setInterval(() => undefined, 60_000);

switch (mode) {
  case 'done':
    print({ stage: 'reading', progress: 5, page: 1, pageCount: 2 });
    print({ stage: 'ocr', progress: 10, page: 2, pageCount: 2 });
    print({ stage: 'finding_questions', progress: 70 });
    print({ stage: 'matching_key', progress: 90 });
    // The last line without a newline: still read.
    process.stdout.write(JSON.stringify(done));
    break;
  case 'probe':
    // What the sandbox gave it: its working directory and environment.
    writeFileSync(join(process.cwd(), 'probe.json'), JSON.stringify({ env: process.env }));
    print(done);
    break;
  case 'error':
    print({ stage: 'reading', progress: 5 });
    print({ stage: 'error', code: process.argv[3] });
    process.exitCode = 1;
    break;
  case 'crash':
    process.stderr.write('Traceback: something broke\n');
    process.exitCode = 3;
    break;
  case 'done-then-crash':
    print(done);
    process.exitCode = 2;
    break;
  case 'exit-without-done':
    print({ stage: 'reading', progress: 5 });
    break;
  case 'hang':
    print({ stage: 'reading', progress: 5 });
    forever();
    break;
  case 'flood': {
    const line = `${JSON.stringify({ stage: 'reading', progress: 1 })}\n`;
    const chunk = line.repeat(Math.ceil(65_536 / line.length));
    const write = () => {
      while (process.stdout.write(chunk));
      process.stdout.once('drain', write);
    };
    write();
    forever();
    break;
  }
  case 'invalid':
    print({ stage: 'parsing', progress: 1 });
    forever();
    break;
  case 'not-json':
    process.stdout.write('hello\n');
    forever();
    break;
  case 'stderr-flood':
    process.stderr.write('x'.repeat(20_000));
    process.stderr.write('THE END');
    process.exitCode = 4;
    break;
  default:
    process.stderr.write(`unknown mode ${mode}\n`);
    process.exitCode = 9;
}
