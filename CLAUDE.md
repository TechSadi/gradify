# Gradify: rules for Claude Code

Gradify is an online exam platform for teachers. Students have no accounts.
"Gradify" is a working name: always use APP_NAME, never hard-code it.

## Read first
- docs/SPEC.md is the source of truth. Then docs/ARCHITECTURE.md,
  docs/SOCKET-EVENTS.md, docs/SECURITY.md, docs/FOLDER-STRUCTURE.md and
  docs/design/DESIGN-NOTES.md. Every screen is in the exported mockups in
  docs/design/ (HTML for exact markup and copy, PDF to see the layout) -
  open the matching screens before building any UI.
- If code and docs disagree, the docs win. If you change a behaviour,
  update the matching doc in the same commit.

## Non-negotiables
- Students never receive correct answers, accepted alternatives, match rules
  or explanations. One serializer builds the student payload.
- The server owns time, answers and grades. Store deadlines; never trust
  client timing or scores.
- Published exam versions are immutable. Attempts point at their version.
- Every query checks ownership (ownerId for teachers, participant for students).
- Teachers never see per-question student answers; analytics are aggregates.
- OWASP ASVS Level 2. Validate every REST body and socket payload with zod.
- Shared types, schemas, events and constants live in packages/shared.
  Never copy them into an app.
- Secrets only in env vars, read only in apps/api/src/config/env.ts
  (and apps/web/src/config.ts). Never commit .env files.
- Free-tier rules: /api/health never touches the DB; no idle polling;
  no headless Chromium; one OCR page at a time; Redis only for rate limits.
- File storage is Backblaze B2 through its S3-compatible API, with the env
  vars S3_ENDPOINT, S3_REGION, S3_ACCESS_KEY_ID, S3_SECRET_ACCESS_KEY,
  S3_BUCKET_UPLOADS. A plain delete only hides a file: delete every version.
- v1 scope is fixed (randomization, exports, analytics, monitoring, OCR are
  in). Do not add features from the "Left for later" list in SPEC.md.

## UI rules
- Match the Style C mockups in light, dark and at 390 px wide.
- Use semantic tokens (bg-primary, text-muted-foreground), never raw hex.
- shadcn/ui + Tailwind + Lucide icons. Copy text from the mockups word for word.
- Keyboard and screen-reader friendly (WCAG 2.2 AA).
- Every page is responsive and built mobile-first. It must work with no
  horizontal scrolling at 360, 390, 768, 1024 and 1440 px wide (phone,
  tablet, laptop, desktop). Follow docs/design/DESIGN-NOTES.md 4.2-4.6 and
  the mobile screens in the exported mockups in docs/design/.
- App shell: sidebar on desktop (>= 1024 px), top bar + bottom tab bar on
  phones. Wide tables become cards or scroll inside their own box on phones.
  Tap targets at least 44 px. Text never overflows its container.
- Any step that adds or changes a screen also adds or updates a Playwright
  check on the 390 px mobile project, including a check that the page has
  no horizontal scroll.

## Workflow for every step
1. Read the docs sections named in the prompt and the related code.
2. Plan: list the files you will create or change, the tests you will
   write, and any question or doc conflict. Wait for my approval.
3. Write the tests first, then the code.
4. Run: pnpm lint, pnpm typecheck, and the relevant tests. Fix failures.
   Never skip, weaken or delete a failing test to make it pass.
   For e2e, run only the specs the step touches
   (pnpm --filter @gradify/e2e exec playwright test <spec>), each new test
   at most twice. The full two-project suite runs once, before the pull request.
5. Finish with a short summary: what changed, how I can check it by hand,
   and anything left undone. Do not commit; I commit.
6. Stay inside the step. If you notice something for a later step, mention
   it in the summary instead of building it.

## Split feature work across subagents
When I ask you to build a feature or step, divide the work among subagents
instead of doing it all yourself. I don't need to ask each time.
- Reading: one subagent reads the docs sections and mockups named in the
  prompt, plus the related code, and reports the requirements, copy and
  any conflicts. Use its report to write the plan.
- Plan: the plan names each subagent, the files it owns and its tests.
  Only start the subagents after I approve the plan.
- Building, split by area so no two subagents edit the same file:
  - shared + API: packages/shared first (the other parts depend on it),
    then the apps/api module, with unit and integration tests;
  - web: the apps/web screens and component tests. It runs at the same
    time, working from the shared contracts written in the plan;
  - e2e + docs: once the others are done, the Playwright specs (including
    the 390 px no-horizontal-scroll check) and the doc updates.
  Split further when a step has several independent routes or screens.
- Every subagent follows the rules in this file: tests first, no weakened
  tests, no commits.
- You stay the integrator. Check each subagent's work against the docs,
  pass questions between subagents, run lint, typecheck and the tests,
  fix what fails, and write the summary.
- Very small changes (one file or a quick fix) don't need subagents.

## Commands
- pnpm dev             start web (3000) + api (4000)
- pnpm build           build every workspace
- pnpm db:up / db:down start or stop Postgres, Redis, Mailpit in Docker
- pnpm db:logs         follow the logs of those three
- pnpm db:migrate      apply Prisma migrations to local DB
- pnpm db:seed         load demo data
- pnpm db:reset        empty the local DB, migrate and seed it
- pnpm db:studio       browse the local DB
- pnpm storage:cors   set the CORS rule on the uploads bucket
- pnpm lint | pnpm typecheck | pnpm test | pnpm test:int | pnpm e2e
- pnpm format | pnpm format:check   Prettier: rewrite files, or only check
- pnpm py:test | pnpm py:lint   import worker (needs its venv, see README)

## Git
- One branch per phase (phase-N-name), one commit per feature or sub-step
  (feat(N.M): ...), one pull request per phase into main.
- Before a phase is merged, /code-review and /security-review must have run on
  the whole branch and their findings must be fixed, or listed in the pull
  request with the reason. Remind me if I ask to merge without them.
