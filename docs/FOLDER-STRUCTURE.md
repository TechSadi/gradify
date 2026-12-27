# Gradify folder structure

The target layout of the repo. Claude Code builds it in milestone 0 (setup); most folders stay empty until the milestone that fills them. Keep this file up to date in the same change as the structure. How the pieces talk to each other is in `docs/ARCHITECTURE.md`.

```text
gradify/
├── CLAUDE.md                         # rules Claude Code reads every session (see below)
├── README.md                         # what it is, how to run it locally, deploy checklist
├── package.json                      # root scripts: dev, build, test, test:int, lint, typecheck, format, db:*, e2e, py:*
├── pnpm-workspace.yaml               # apps/*, packages/*, e2e
├── turbo.json                        # task pipeline and caching
├── tsconfig.base.json                # strict TypeScript settings shared by every workspace
├── eslint.config.mjs / .prettierrc   # one lint and format config for the repo (ESLint flat config)
├── .prettierignore / .editorconfig   # what Prettier skips; editor defaults
├── .gitignore / .nvmrc               # ignored files; Node 22
├── .dockerignore                     # what the API image build never sees (.env files, web app, docs)
├── .gitattributes                    # LF line endings on every system
├── pnpm-lock.yaml                    # exact dependency versions, always committed
├── docker-compose.yml                # local Postgres 16 + Redis 7 (Mailpit for emails)
├── .env.example                      # every env var, documented, no secrets
├── .github/
│   ├── workflows/ci.yml              # lint + typecheck + unit + integration + Python + e2e smoke + dependency audit, every push and PR (bundle size later)
│   ├── workflows/deploy.yml          # main → Render deploy hook → health check → Vercel
│   ├── workflows/backup.yml          # nightly pg_dump → encrypted → B2
│   └── dependabot.yml
├── docs/
│   ├── SPEC.md                       # product spec (source of truth)
│   ├── ARCHITECTURE.md               # how the code implements the spec
│   ├── SOCKET-EVENTS.md              # every event, payload, permission and rate limit
│   ├── SECURITY.md                   # security controls, checklist, accepted risks
│   ├── FOLDER-STRUCTURE.md           # this file
│   ├── DEPLOY.md                     # written in milestone 7
│   ├── decisions/                    # short notes on choices made (ADRs), 0001-*.md
│   └── design/
│       ├── DESIGN-NOTES.md           # how to read the mockups, routes, tokens, layout rules
│       └── Gradify*.html / *.pdf     # the exported mockups: every screen
├── packages/
│   └── shared/                       # @gradify/shared — TypeScript source, no build step
│       └── src/
│           ├── index.ts
│           ├── constants.ts          # MAX_STUDENTS_PER_SESSION = 150, JOIN_CODE_LENGTH = 6, AUTOSAVE_DEBOUNCE_MS, GRACE_SEC…
│           ├── plans.ts              # free-plan limits (Pro later = config change)
│           ├── labels.ts             # copy shared by pages and exports: how an attempt ended, attempt status, question type
│           ├── errors.ts             # error code union + default messages
│           ├── events.ts             # Socket.IO event names, payload types, clientEventSchemas
│           ├── schemas/              # zod: auth, user, exam, question, session, student, import, results; text.ts (shared text fields)
│           ├── types/                # DTOs: ExamDTO, StudentQuestion, RosterRow, ResultsDTO, realtime.ts…
│           ├── exam/
│           │   ├── validateExam.ts   # publish checklist rules (builder + API)
│           │   └── shuffle.ts        # seeded question/option order
│           ├── grading/
│           │   ├── normalize.ts      # fill-blank matching rules
│           │   └── grade.ts          # pure grading per type
│           └── session/
│               ├── state.ts          # effectiveState(session, now)
│               └── deadline.ts       # deadline maths incl. pause/resume
├── apps/
│   ├── api/                          # @gradify/api — NestJS 11
│   │   ├── Dockerfile                # node:22-trixie-slim (Python 3.13), built from the repo root; python venv at /opt/venv (workers/import), build, runtime with tesseract
│   │   ├── jest.config.js            # unit tests; jest.int.config.js for integration tests
│   │   ├── webpack.config.js         # nest build: bundles packages/shared into dist/main.js
│   │   ├── render.yaml               # Render Blueprint: one free web service, every env var listed without its value
│   │   ├── prisma.config.ts          # Prisma command line: schema path, migration URL
│   │   ├── prisma/
│   │   │   ├── schema.prisma
│   │   │   ├── migrations/           # incl. 0002_append_only (versions + audit triggers)
│   │   │   ├── reset.ts              # empties the local database
│   │   │   ├── seed.ts               # mockup demo data (Dr. A. Ndiaye, 38 students…)
│   │   │   └── seed/                 # the demo data itself
│   │   ├── scripts/                  # storage-cors.ts (`pnpm storage:cors`: CORS rule on the uploads bucket)
│   │   ├── test/                     # integration/*.int-spec.ts, support/ (Testcontainers setup, factories, socket.ts: socket.io-client helpers, fakeStorage.ts: in-memory B2 that keeps versions, zip.ts: test DOCX/ZIP files)
│   │   └── src/
│   │       ├── main.ts               # bootstrap: helmet, CORS, cookies, pino, shutdown hooks (Socket.IO attaches in realtime/gateway.ts)
│   │       ├── app.module.ts
│   │       ├── app.setup.ts          # middleware in order, shared by main.ts and the tests
│   │       ├── config/env.ts         # reads and validates env vars at boot (only place that reads process.env)
│   │       ├── generated/prisma/     # Prisma client, generated, not committed
│   │       ├── prisma/               # PrismaService with the transaction and purge helpers
│   │       ├── common/
│   │       │   ├── guards/           # AuthGuard (teacher), StudentGuard, VerifiedEmailGuard, RateLimitGuard
│   │       │   ├── pipes/            # ZodValidationPipe, uuidParam, pageParam (1-based page number in the path)
│   │       │   ├── filters/          # AllExceptionsFilter → { error: { code, message } }
│   │       │   ├── decorators/       # @CurrentUser, @CurrentParticipant, @Public
│   │       │   └── errors/           # AppError
│   │       ├── modules/              # one folder per feature: module, controller, service, serializer, tests
│   │       │   ├── health/
│   │       │   ├── auth/             #   incl. google/, data/breached-passwords.txt
│   │       │   ├── users/
│   │       │   ├── exams/
│   │       │   ├── questions/
│   │       │   ├── dashboard/        #   the stat cards
│   │       │   ├── imports/          #   upload URL, create (inspect.ts: magic bytes, ZIP limits, SHA-256), get, retry; importReview.service.ts (drafts: edit, approve, remove, approve all, add to exam), importPages.service.ts + pageRenderer.ts (page PNGs rendered on demand), draftMerge.ts (what a retry keeps)
│   │       │   ├── sessions/
│   │       │   ├── student/          #   join, token, attempt read/start/submit/result
│   │       │   ├── attempts/         #   start, read, watch, saveAnswer, finalize; responseFit.ts (response fits the question)
│   │       │   ├── grading/
│   │       │   ├── live/             #   live.service.ts (ownership, snapshot, rows), live.serializer.ts (RosterRow), rosterStatus.ts, sessionCommands.service.ts + .module.ts (start, pause, resume, end, live end timer)
│   │       │   ├── integrity/        #   integrity.service.ts (integrity:event: store, count, Strict auto-submit), integrityRules.ts (what counts, merging, limit), flagSummary.ts (flag count, latest flag, no full screen, for the roster and results), devices.service.ts (multiple devices, one connection in Strict)
│   │       │   ├── results/
│   │       │   ├── analytics/
│   │       │   ├── exports/          #   exports.service.ts (rate limit, audit, headers), filename.ts, timezone.ts, xlsx/ (resultsWorkbook.ts: ExcelJS streaming writer, escapeCell.ts: formula injection), labels.ts (mode and state labels shared by both formats), pdf/ (engine.ts: pdfmake with bundled fonts and no URL or file access, theme.ts: Style C colours and sizes, format.ts, resultsReport.ts, fonts/: Plus Jakarta Sans 500/700/800 and Noto Sans 500/700 TTF + OFL.txt, OFL-NotoSans.txt)
│   │       │   ├── limits/           #   LimitsService: check, consume (usage_counters)
│   │       │   ├── audit/            #   AuditService: the only code that writes audit_logs
│   │       │   ├── maintenance/      #   maintenance.service.ts (cleanups on boot and on activity), activity.interceptor.ts (reports requests)
│   │       │   ├── email/            #   EmailService, transports/ (SMTP, Resend), templates/*.tsx (verify-email, reset-password, import-finished, results-ready)
│   │       │   └── jobs/             #   jobQueue.ts (JobQueue), jobRunner.ts (JobRunner), jobs.module.ts
│   │       ├── realtime/
│   │       │   ├── realtime.module.ts # RealtimeModule: provides the gateway (imports LiveModule)
│   │       │   ├── gateway.ts        # Socket.IO setup on Nest's HTTP server, registers handlers
│   │       │   ├── types.ts          # SocketIdentity, AppServer, AppSocket
│   │       │   ├── socketAuth.ts     # handshake JWT check, open-socket cap, private rooms
│   │       │   ├── handler.ts        # onEvent wrapper: rate limit → zod → handler → ack
│   │       │   ├── socketRateLimit.ts # per-identity limits, in memory
│   │       │   ├── rooms.ts          # Socket.IO room names
│   │       │   ├── presence.ts       # in-memory participant presence (10 s grace)
│   │       │   ├── presence.module.ts # PresenceModule (global, Prisma only)
│   │       │   ├── rosterBatcher.ts  # 1 s batching of roster:update, lobby:count every 2 s
│   │       │   ├── roster.module.ts  # RosterModule (global, imports LiveModule)
│   │       │   ├── deadlineScheduler.ts # DeadlineScheduler + SchedulerModule (Prisma only): attempt and window timeouts, sweeper, boot recovery
│   │       │   ├── socketHub.ts      # SocketHub (global): the io server for services that emit, attached by the gateway
│   │       │   └── handlers/         # attempt.handlers.ts (attempt:watch, answer:save), clock.handlers.ts (clock:ping), live.handlers.ts, session.handlers.ts (session:start|pause|resume|end), integrity.handlers.ts (integrity:event), participantOf.ts (the student behind a socket)
│   │       └── lib/
│   │           ├── logger.ts
│   │           ├── clientIp.ts       # IP address of a socket handshake, by TRUST_PROXY_HOPS
│   │           ├── keyedLock.ts      # in-memory mutex per key (attempt:<id>, session:<id>)
│   │           ├── storage/          # B2 client, presign, keys, StorageService (deletes every version), cors.ts
│   │           ├── redis.ts          # Upstash client with in-memory fallback
│   │           ├── importProcess.ts  # spawns the Python worker: python -I, env allow-list, prlimit (Linux), timeout, stdout cap
│   │           └── ids.ts            # join codes, uuidv7 (ids needed before the insert)
│   └── web/                          # @gradify/web — Next.js 15 App Router
│       ├── next.config.ts            # rewrites /api/* → API_ORIGIN, security headers, CSP
│       ├── tailwind.config.ts        # maps tokens.css to Tailwind names
│       ├── postcss.config.mjs
│       ├── vitest.config.ts
│       ├── components.json           # shadcn/ui config
│       ├── public/
│       │   ├── favicon.svg
│       │   ├── apple-touch-icon.png
│       │   └── sounds/one-minute.mp3
│       └── src/
│           ├── middleware.ts         # signed-in hint redirects only
│           ├── config.ts             # APP_NAME, APP_URL, SOCKET_URL (validated; only place that reads process.env)
│           ├── env.d.ts              # types of those variables
│           ├── test/                 # Vitest setup, expectAccessible (axe), page.ts (fake visibility, focus and full screen)
│           ├── app/
│           │   ├── layout.tsx        # fonts, theme script, providers
│           │   ├── not-found.tsx     # 404 screen
│           │   ├── error.tsx
│           │   ├── (public)/         # page.tsx (homepage), privacy/, terms/
│           │   ├── (auth)/           # signup/, signin/, forgot-password/, reset-password/, verify-email/
│           │   ├── (teacher)/        # layout.tsx (RequireTeacher)
│           │   │   ├── (shell)/      # layout.tsx (app shell: sidebar, top bar, tab bar)
│           │   │   │   ├── dashboard/  analytics/  settings/
│           │   │   │   ├── exams/    # page.tsx, new/, [examId]/import|import/[jobId]|publish
│           │   │   │   └── sessions/ # page.tsx, [sessionId]/submissions
│           │   │   └── (focus)/      # full-width screens without the shell
│           │   │       ├── exams/    # [examId]/edit|preview
│           │   │       └── sessions/ # [sessionId]/live|results
│           │   ├── (student)/        # join/, j/[code]/, exam/[code]/ (page, lobby/, done/)
│           │   └── dev/design-system/ # living style guide, not in production
│           ├── styles/               # tokens.css (light + dark), globals.css
│           ├── components/
│           │   ├── ui/               # shadcn/ui: Button, Input, Card, Dialog, Tabs, Switch, Badge, Table, Sonner…
│           │   ├── layout/           # Sidebar, TopBar, MobileTabBar, navigation.ts, PageContainer, PageHeader, FocusHeader, PublicNavbar, ExamCodeField, AuthSplit, Stage, SkipLink
│           │   ├── brand/            # Logo
│           │   └── common/           # ThemeProvider, ThemeToggle, SegmentedRadio, Avatar, StatusPill, StatCard, EmptyState, LoadError, ConfirmDialog, MessageCard, UsageMeter, ConnectionBanner, QrCode
│           ├── features/             # one folder per feature: components, hooks, api, messages.ts
│           │   ├── home/  auth/  dashboard/  exams/  publish/  preview/
│           │   ├── builder/          # Builder, QuestionCard (drag, store) around QuestionCardBody (shared with the import review), QuestionEditor, AnswerChoices…
│           │   ├── import/           # ImportScreen + UploadStep, ImportJobScreen, ProcessingStep, ImportFailed, ReviewScreen, PageViewer, DraftCard, DraftBadges, ReviewFooter, ImportDone, api.ts, useUpload, useImportUpdates, importFixtures, messages.ts
│           │   ├── sessions/  results/  settings/
│           │   ├── submissions/      # SubmissionsScreen, SubmissionRow (row menu), StudentDetailsDialog (?student=), MonitoringTimeline, useAllowRejoin, api.ts, format.ts, messages.ts
│           │   ├── analytics/        # AnalyticsScreen: the /analytics index (SessionsTable variant "analytics")
│           │   ├── live/             # LiveView, LiveLobby, LiveRunning (stats, Pause/Resume, End dialog, Cancel session, Exam ended), RosterTable, RosterStatusPill, useLiveSession, liveReducer, liveFixtures, messages.ts
│           │   ├── join/             # JoinFlow, JoinCard, Lobby (waiting room with lobby:count)
│           │   ├── exam/             # ExamView, QuestionCard, QuestionNavigator, useAttempt, useAnswer, useSubmit, SubmitDialog, offlineQueue (IndexedDB), retry (automatic retries of reads), useServerClock, TimerPill, BlockingOverlay (modal that can't be closed), PausedOverlay, monitoring/ (useMonitoring, watchPage: one absence = one event, blockClipboard, integrityQueue (localStorage), fullscreen + useFullscreen, FullscreenOverlay)
│           │   └── done/             # DoneScreen: Submitting…, Time’s up, submitted by monitoring, Submitted with the score
│           ├── lib/                  # api.ts, query/ (QueryProvider), socket.ts, useConnection.ts, features.ts (SHOW_PLANS), auth/, securityHeaders.ts, utils.ts (cn), sound.ts, format.ts (dates, durations), download.ts (file downloads from /api under the server's file name)
│           └── hooks/
├── scripts/
│   └── py.mjs                        # runs pytest and ruff with the worker's venv (py:test, py:lint)
├── workers/
│   └── import/                       # Python (3.12 or newer) package gradify_import (run by the API, never on its own server)
│       ├── pyproject.toml            # pymupdf, python-docx, pytesseract, pillow; pytest, ruff
│       ├── gradify_import/
│       │   ├── __main__.py           # CLI: --in, --max-ocr-pages, --render-page N --out file; JSON lines to stdout
│       │   ├── model.py              # Line, Extracted, UnreadableFile (shared by extractors and parser)
│       │   ├── extract_pdf.py
│       │   ├── extract_docx.py
│       │   ├── ocr.py                # Tesseract on scanned pages: one page at a time, within --max-ocr-pages
│       │   ├── parse.py              # numbering, options, TF, blanks, answer key
│       │   ├── flags.py              # confidence (penalty per flag, OCR word confidence), duplicates
│       │   ├── output.py             # draft and done/error records, text limits
│       │   ├── pipeline.py           # process(path): extract, OCR, parse, flag; the done record
│       │   └── render.py             # one PDF page to a 150 DPI PNG for the review screen
│       └── tests/
│           ├── fixture_specs.py      # each fixture as data: printed lines and expected drafts
│           ├── make_fixtures.py      # run by hand: renders fixtures/ and golden/ from the specs
│           ├── accuracy.py           # golden scoring (6 fields per draft) and contract checks
│           ├── conftest.py           # prints the accuracy table after every pytest run
│           ├── test_golden.py        # per-fixture and overall accuracy, no invented answers
│           ├── fixtures/             # generated papers (PDF, DOCX, scanned PDF); real papers later
│           └── golden/               # expected drafts per fixture
└── e2e/                              # @gradify/e2e — Playwright tests (own workspace package)
    ├── playwright.config.ts          # desktop Chromium + mobile WebKit (390 px)
    ├── tests/                        # smoke, auth, builder, publish, join, live, exam, done, scheduled, shuffle, student-flow, offline, monitoring, a11y … (*.spec.ts) + shared helpers (student.ts, network.ts: networkSwitch …)
    └── load/                         # k6 scripts: live-150.js, autosave-burst.js
```

## Naming rules

- Packages are `@gradify/<name>` internally; renaming the product only touches `APP_NAME` and copy, not package names.
- Files: `kebab-case` for routes (Next.js folders), `camelCase.ts` for modules and hooks, `PascalCase.tsx` for React components (except `components/ui/`, which keeps the lowercase names shadcn/ui generates and imports), NestJS's `<feature>.<kind>.ts` (`exams.service.ts`).
- Tests sit next to the code: `*.test.ts(x)` (Vitest, shared and web), `*.spec.ts` (Jest unit, API). Two kinds have their own folder: `apps/api/test/integration/*.int-spec.ts` (API integration) and `e2e/tests/*.spec.ts` (Playwright).
- One feature per folder on both sides (`apps/api/src/modules/<feature>`, `apps/web/src/features/<feature>`), so the commit for one feature touches one folder per side plus `packages/shared`.

## What goes in `CLAUDE.md`

Short and strict. Claude Code reads it on every task:

1. Read `docs/SPEC.md` first; follow `docs/ARCHITECTURE.md`, `docs/SOCKET-EVENTS.md`, `docs/SECURITY.md` and `docs/design/DESIGN-NOTES.md`. Update the matching doc in the same change as the code.
2. Non-negotiables: students never receive correct answers, match rules or explanations; the server owns timers and grading; published versions are immutable; every query checks ownership (`ownerId` or participant); teachers never see per-question student answers; OWASP ASVS L2.
3. Shared types, schemas, events and constants live in `packages/shared`. Never copy them.
4. Plan first, then tests, then code. Never skip, weaken or delete a failing test to make CI green.
5. One pull request per phase, one commit per feature. Run `/code-review` and `/security-review` and fix what they find before merging.
6. Secrets only in env vars, read only in `config/env.ts`. Never commit `.env`.
7. Every screen must match the Style C mockups in light, dark and at 390 px. Use tokens, never raw hex.
8. Never hard-code the product name; use `APP_NAME`.
9. Keep the free-tier rules: `/api/health` never touches the DB; no idle polling; no headless Chromium; one OCR page at a time.
