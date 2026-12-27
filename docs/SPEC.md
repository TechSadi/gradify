# Gradify: final product spec

Status: final for version 1. Sources: the v1 plan (https://claude.ai/artifact/Ka5Wq8FJzEdFS7Ssm8hzJX, approved 2026-12-09), the final Style C mockups (https://claude.ai/artifact/DX7owKZQK4ftitftvGy9Mp) and Sadibou's decisions recorded on 2026-12-09. If this file and the code disagree, this file wins. If this file and the v1 plan disagree, this file wins (it includes later decisions).

"Gradify" is the **working name**. The final name is decided later, so the name, logo and domain come from one config value (`APP_NAME`) and are never hard-coded.

## What Gradify is

Gradify is a web app where a teacher creates an exam in minutes (or imports an existing paper from PDF or Word), shares a 6-digit code, runs it live in class or on a schedule, and gets marked results the moment students submit. Students join from any phone or laptop with the code and their name. They never create an account.

**Who it's for:** independent teachers, lecturers and tutors who want to run fair online exams without their school adopting a platform. First users: lecturers at Sadibou's university.

**The promise:** *Online exams, made simple for teachers.*

**What makes it different:**

- **Paper to exam in minutes.** Upload a PDF or Word paper, even a scanned one. Gradify turns it into editable questions, and the teacher reviews every one before it goes live.
- **One exam, two modes.** The same exam runs as a Live classroom session today and a Scheduled exam next week, with no copying.
- **Never lose an answer.** Every answer autosaves, survives refreshes, dropped Wi-Fi and server restarts, and submitting twice can't create two submissions. The server keeps time.
- **Instant, useful results.** Automatic marking, the hardest questions, score distribution, and one-click PDF or Excel exports.
- **Students just need the code.** No app, no account, small pages that work on cheap phones and slow networks.
- **Everything free in v1**, with monthly limits designed in from day one, so a later Pro plan raises limits instead of taking features away.

## How it works

1. **Sign up (teacher).** With Google or email and password, then verify the email with a 6-digit code.
2. **Create an exam.** Start from scratch, import a PDF or Word paper, or duplicate a past exam. Add multiple choice (one correct answer), true/false and fill-in-the-blank questions, with points.
3. **Review and publish.** A checklist blocks publishing until every question is valid. Choose **Live in class** or **Scheduled**, the time limit, shuffling and browser monitoring, then **Publish exam**. Gradify shows the exam code, link and QR code. Publishing locks that version.
4. **Students join.** They open Gradify, type the code (or scan the QR, or open the link), type their full name and start. In a live session they wait until the teacher presses Start.
5. **Students take the exam.** Answers save automatically. The server owns the timer; a soft sound plays at one minute left and the exam submits itself at zero.
6. **Results.** Each student sees only their score. The teacher sees results, question analytics and a list of every student with monitoring flags, and exports to PDF or Excel.

## Product decisions

- **Only teachers have accounts.** Students have no accounts, no dashboard and no history. They join with code + full name, take the exam and see their score.
- Sign-in: **Google and email/password** at launch. Email must be verified before creating exams.
- **Students see only their score** after submitting ("12 / 15 · 80%"). No correct answers, no explanations in v1. This is always on.
- **The timer auto-submits at zero**, with a short soft sound and a visual warning at one minute left. Students can mute the sound.
- **The server owns time, answers and grades.** Deadlines are stored per attempt; clients only display them.
- **Teachers never see per-question student answers.** The Submissions page lists students with score and monitoring flags; clicking a student opens a pop-up card with start/submit times, time taken, marks, how it ended, rank and monitoring flags. Question analytics are aggregates only.
- **Live classroom roster** shows students as horizontal table rows (not tiles).
- **Two modes:** Live classroom (teacher starts, pauses and ends; everyone shares one end time) and Scheduled (open and close times; each student gets the full time limit, never past closing).
- **Question types:** multiple choice with exactly one correct answer, true/false, fill-in-the-blank with accepted alternatives. No multi-answer, essay or short-answer marking in v1.
- **Import:** PDF and DOCX, scanned PDFs with OCR, mandatory teacher review. A correct answer is never guessed; it comes from an answer key in the file or from the teacher.
- **Randomization, PDF/Excel exports, detailed analytics, browser monitoring and OCR are all in v1 and free.** They may become Pro later. (Firm decision; don't propose cutting them.)
- **Browser monitoring** levels Off / Standard / Strict. No webcam, no microphone, no AI. Flags are signals, not proof.
- **150 students per session** on the free plan.
- **Published versions are immutable.** Editing after publishing creates a new version; students who already started are unaffected.
- **English only** in v1. Strings are kept per feature so translation can come later.
- **Free hosting** for the first launch (Vercel, one Render service kept awake, Neon, Upstash, B2). Move to paid hosting before charging for Pro.
- **Look:** Style C · Navy & cream, light and dark themes, following the device by default with a sun/moon override.
- **Built solo with Claude Code.** Target: a lecturer demo in about 2 weeks, full v1 in about 8 part-time weeks.

## Design

The design is finished and covers every v1 screen, desktop and phone, light and dark.

- Design canvas (Style C page, 4 rows: desktop light, desktop dark, mobile light, mobile dark): https://claude.ai/artifact/DX7owKZQK4ftitftvGy9Mp#page-style-c
- Interactive demo (all 21 screens, "All screens" menu, light/dark and Desktop/Mobile switches): https://claude.ai/artifact/2K3yTCKbzRWCW4s54BSuqA
- How to read the mockups, routes, tokens, layout rules, theme, logo and icons: `docs/design/DESIGN-NOTES.md`

**Visual style:**

| Token | Light | Dark | Used for |
| --- | --- | --- | --- |
| Background | #FBF8F3 (cream) | #161C27 | Page |
| Card / surface | #FFFFFF / #F4EFE6 | #1F2735 / #263042 | Cards, table headers, panels |
| Border | #E8E1D4 | #313C50 | 1 px warm borders |
| Text / muted | #253041 / #667085 | #EAEEF4 / #93A0B4 | Text |
| Primary (navy) | #2C3648 | #0B7AB0 | Primary buttons, sidebar (light) |
| Sky blue | #1EA7E1 (soft #E6F6FC) | #1EA7E1 (soft #173447) | Selection, links, focus, toggles |
| Amber | #F2A541 | #F2A541 | Progress, highlights, homepage curve |
| Correct | #059669 | #10B981 | Correct answers, submitted |
| Warning | #EA580C | #FB923C | Builder issues, monitoring flags, last minute |
| Font | Plus Jakarta Sans | same | Everything (400–800) |
| Icons | Lucide | same | Everywhere |
| Components | shadcn/ui + Tailwind CSS (CSS variables) | same | |

**Layout rules:**

- Teacher pages use a **navy left sidebar** (Overview, Exams, Sessions, Analytics, Settings, a free-plan usage card, profile). On phones it becomes a slim top bar plus a **bottom tab bar** (Home, Exams, Sessions, Analytics, Settings); wide tables scroll sideways.
- Public homepage: exam.net-style wavy navy header with an amber curved band, two-size headline ("Online exams," 34 px over "made simple for teachers" 52 px, weight 500, normal spacing), a small ~420 px dashboard glimpse card, no floating stats. Navbar holds the student exam-code field and Teacher sign up / sign in.
- Student pages are distraction-free: no sidebar, big lettered answer cards (≥ 62 px tall), timer and Saved status in the header.
- Pill buttons, 16 px cards, 14 px answer options, 4 px spacing grid, shadows only on pop-overs, status always colour + label.

## Screens

| Screen | What it's for | What's on it |
| --- | --- | --- |
| Homepage | Explain Gradify, route teachers and students | Navbar (How it works, Features, FAQ, exam-code field, Teacher sign up, Teacher sign in, theme), hero with two CTAs, 3 steps, 6 features, "Students just need the code" band, FAQ, footer |
| Student join | Get a student into an exam | Code → "Exam found" (title, teacher, questions, minutes) → full name → waiting room (live) |
| Teacher sign up | Create a teacher account | Google button, full name, work or school email, password with strength hint, school (optional), terms |
| Teacher sign in | Get back in | Google button, email, password, forgot password, keep me signed in |
| Forgot / reset password | Reset access | Email → check inbox (resend countdown) → new password → done |
| Verify email | Activate the account | 6-digit code, resend, change email → verified (Create my first exam / Go to dashboard) |
| Dashboard | Start of the teacher's day | Greeting, Import / New exam, 4 stat cards, LIVE NOW banner, exams table with status tabs |
| My exams | All exams | Card grid with tabs (All, Drafts, Scheduled, Live, Closed), sort, status-specific action |
| Create exam | Start a new exam | Start from scratch / Import / Duplicate, then title, course, time limit, instructions |
| Exam builder | Write and edit questions | Stats bar, one card per question with inline correct answer, Import, Add question, Publish checklist, Settings / Preview / Publish |
| Import PDF / Word + review | Turn a paper into questions | Upload (20 MB, scans OK) → processing steps → side-by-side review with flags, approve, add to exam |
| Exam settings + publish | Configure and publish | Mode, schedule, time limit, auto-submit, shuffle, monitoring, full name required, score-only, max students; review card; published state with code, link, QR |
| Sessions | Live and scheduled sessions | Tabs Live now / Upcoming / Past, LIVE NOW banner, table with code, students and actions |
| Live classroom | Run a live exam (projector-friendly) | Lobby: join instructions, big code, QR, joined count, Start exam, Cancel session (a session that won’t be used). Running: time left, submitted count, roster rows with progress and monitoring, End exam now |
| Results & analytics | See how it went | Tabs Overview (stats, distribution, hardest questions), Questions (per-question table), Students; Export PDF / Excel |
| Student submissions | Review students and flags | Filters (All, Flagged, No flags), rows with name, score, flag badge, View details → pop-up card |
| Account settings | Manage account and plan | Profile and sign-in (profile, Google, password, appearance, delete), Plan and usage (meters), Notifications |
| Student exam | Take the exam | Header (title, Saved, timer), question card, lettered options or answer box, flag, Previous / Next, navigator, monitoring notice |
| Submitted / time's up | Close the loop | Submitting… / Time's up / Submitted with score only |
| Errors | Explain what went wrong | 404, wrong code, not open yet, closed, session full (150), connection lost (reconnecting) |

Routes for each screen are in `docs/design/DESIGN-NOTES.md` › Screen inventory and routes.

## User flows

1. **New teacher.** Homepage → Teacher sign up (Google or email) → Verify email → "Create my first exam" → Create exam.
2. **Build and publish.** My exams → New exam → builder (or Import → review → add questions) → Settings and publish → Publish exam → code, link and QR.
3. **Live class.** Sessions (or the dashboard banner) → Live classroom → project the code and QR → students join and appear in the roster → Start exam → watch progress and flags (pause/resume if needed) → End exam now or time runs out → Results.
4. **Scheduled exam.** Publish with opens/closes times → share the link → students take it inside the window → it closes on its own → "Results are ready" email, if at least one student started → Results. No email when the teacher ends it early.
5. **Student.** Homepage code field, `/join`, a link or the QR → code → name → (waiting room in live mode) → exam → submit (or auto-submit at zero) → score.
6. **Student connection trouble.** Wi-Fi drops → answers saved on the device, timer keeps going → reconnects and syncs. Browser closed → reopen the link on the same device and continue. New device → teacher allows "continue on another device" → join with the same name.
7. **Review results.** Results (Overview, Questions, Students) → Submissions → click a flagged student → pop-up with times and flags → Export PDF or Excel.
8. **Manage account.** Settings → profile, password or Google link, appearance, plan usage, notifications, or delete account.

## Version 1 features

| Area | What a teacher or student can do | Real-time? |
| --- | --- | --- |
| Teacher accounts | Sign up with Google or email, verify email (6-digit code), sign in, keep me signed in, forgot/reset password, change password, link Google, sign out of all devices, delete account | No |
| Exam builder | MCQ (one correct, 2–6 options), true/false, fill-in-the-blank (accepted alternatives, case/accents/punctuation rules), points, optional explanation (stored, not shown to students in v1), reorder, duplicate, delete, autosaved draft, preview as student | No |
| Validation and publish | Publish checklist; publishing blocked until valid; immutable versions; publish creates a session with code, link and QR | No |
| Import | PDF and DOCX, scanned PDF OCR, detection of the three question types and answer keys, confidence and flags (OCR, no answer, duplicate, ambiguous), side-by-side review, approve/edit/remove, nothing lost on failure | Progress live |
| Live classroom | Lobby with code + QR, real-time roster rows, Start / Pause / Resume / End, live submitted counts and flags, late join (setting) | Yes |
| Scheduled exams | Opens/closes window, full time limit per student capped at closing, before-open and after-close messages, end early | Roster live |
| Taking an exam | Join with code + name, instructions, navigator, flag for review, autosave with Saved indicator, offline queue, same-device resume, other-device resume with teacher permission, server timer, 1-minute sound, auto-submit, idempotent submit, score-only result | Yes |
| Randomization | Shuffle question order and MCQ option order per student, stored per attempt | No |
| Grading | Instant automatic marking against the frozen version | No |
| Analytics | Submitted, average, median, highest, average time, score distribution, per-question % correct, discrimination, most common wrong answer, time per question, per-student list, trends across sessions of the same exam | Live while running |
| Submissions | Student list with score and monitoring flags, filters, details pop-up (times, marks, how it ended, rank, flags) | No |
| Exports | Results + analytics as Excel and PDF | No |
| Monitoring | Off / Standard / Strict: tab/focus changes, blocked copy/paste/right-click, multiple devices, fullscreen (Strict), optional auto-submit after N violations (Strict), per-student timeline | Yes |
| Limits and usage | Free-plan meters, warning at 80%, soft block at 100% that never interrupts a running exam | No |
| Audit log | Sign-ins, publishing, session start/pause/end, submits, exports, account deletion | No |
| Notifications (email) | Results ready (a scheduled exam closed on its own and at least one student started), import finished; each toggleable. Usage warning: postponed with the limits | No |
| Polish | Light and dark mode, responsive phone layouts, reconnects automatically, reduced motion, keyboard and screen-reader friendly | — |

**Left for later (do not build in v1):** multi-answer MCQ, essay or short-answer manual grading, showing correct answers or feedback to students, webcam/microphone/AI proctoring, LMS integrations (Google Classroom, Moodle), schools and multi-teacher organisations, co-teachers, payments and the Pro plan, native mobile apps, languages other than English, student accounts or history, question banks with tags (see Open questions), exam paper and answer key PDFs.

## Free-plan limits

**Hidden for now (decided 2026-12-21, step 3.8).** The app is presented as completely free, with no plans or usage in the UI. `SHOW_PLANS` in `apps/web/src/lib/features.ts` is `false`: it hides the sidebar meter, the dashboard's "Attempts this month" card, Settings › Plan and usage, and the "Usage limits" notification. The code, the usage counters and the limits below stay, so a subscription can be added later.

| Limit | Free v1 | Pro later (idea) |
| --- | --- | --- |
| Published exams per month | 20 | Unlimited |
| Students per session | 150 | 500+ |
| Student attempts per month | 1,000 | 10,000+ |
| OCR pages per month (scanned PDFs) | 50 | 1,000 |
| Upload file size | 20 MB | 100 MB |
| Questions per exam | 200 | 500 |
| Storage for uploads | 500 MB | 10 GB |
| Result history kept | 12 months | Unlimited |
| Exports | Unlimited | Unlimited + branded reports |

Meters in the sidebar and Settings › Plan and usage; warning at 80%; soft block at 100% on new actions only; usage resets on the 1st of each month.

## Architecture

A Next.js web app on Vercel and one NestJS backend on a single Render service (REST + Socket.IO + background work), with Postgres on Neon. Full detail: `docs/ARCHITECTURE.md`.

```
Next.js (Vercel) ──/api/* rewrite──▶ NestJS on Render (REST + Socket.IO + jobs) ──▶ Neon Postgres
browser ─────────── wss (direct) ──▶          │ spawns python import/OCR per job ──▶ Upstash Redis (rate limits)
browser ─── presigned PUT ─────────▶ Backblaze B2 (uploads, backups)            ──▶ Resend (email)
```

| Layer | Choice |
| --- | --- |
| Web | Next.js 15 (App Router), React 19, TypeScript, Tailwind CSS, shadcn/ui, Lucide, TanStack Query, react-hook-form + zod, socket.io-client, next-themes |
| API | NestJS 11 on Node 22, Prisma, Socket.IO, zod (shared schemas), Argon2id, pino, ExcelJS, pdfmake |
| Database | PostgreSQL (Neon), JSONB for question content and version snapshots |
| Import worker | Python 3.12 or newer: PyMuPDF, python-docx, Tesseract (pytesseract), run as a sandboxed child process |
| Storage / email / errors | Backblaze B2, Resend, Sentry |
| Repo | pnpm + Turborepo monorepo: `apps/web`, `apps/api`, `workers/import`, `packages/shared`, `e2e` |

**The rules that matter most:**

1. **The server owns the clock.** Store `deadlineAt` per attempt (and `endsAt` per live session), never a countdown. Clients show `deadlineAt − (now + serverOffset)`. Auto-submit happens on the server even if the browser is gone.
2. **Answer secrecy.** The student exam payload is built by one serializer that copies only `id, number, type, stem, points, options`. Grading runs only on the server.
3. **Immutable versions.** Every attempt points at the exact `ExamVersion` it was taken on.
4. **Ownership in every query.** Teacher data is always filtered by `ownerId`; student data by the participant in the token.
5. **Never lose an answer.** Autosave is an upsert guarded by `clientSeq`; submit is idempotent with a `submitKey`; unsent answers wait in IndexedDB.

**Data models (Postgres tables):**

| Table | Key fields | Notes |
| --- | --- | --- |
| users | email, emailVerifiedAt, passwordHash?, name, displayTitle, school, plan, theme, notification prefs, sessionVersion | Teachers only |
| oauth_accounts, refresh_tokens, email_codes, password_resets | — | Auth support tables; tokens stored hashed |
| exams | ownerId, title, course, instructions, timeLimitSec, status, draftRevision, currentVersionId | Editable draft |
| questions | examId, position, type, stem, options [{id,text}], correct, matchRules, points, explanation, source, importConfidence | Stable option ids |
| exam_versions | examId, versionNo, snapshot (JSONB), totalPoints, contentHash, publishedAt | Immutable |
| exam_sessions | examId, versionId, mode, joinCode (6 digits), state, opensAt, closesAt, timeLimitSec, startedAt, endsAt, pausedAt, settings, maxStudents | Code unique while not ended |
| participants | sessionId, name, nameKey, tokenHash, rejoinAllowedUntil, joinedAt | A student in one session (no account) |
| attempts | participantId, versionId, questionOrder, optionOrders, status, startedAt, deadlineAt, submittedAt, submitReason, submitKey, score, violationCount | Server sets deadlineAt |
| answers | attemptId + questionId, response, clientSeq, timeSpentMs, isCorrect, pointsAwarded | Upsert, newer seq wins |
| integrity_events | attemptId, type, at, durationMs | Monitoring timeline |
| import_jobs, import_drafts | file, status, stage, progress / draft text, options, proposedCorrect, confidence, flags | Draft becomes a question only once the teacher approves it and adds it to the exam |
| usage_counters | userId, period, examsPublished, attempts, ocrPages, storageBytes | Free-plan limits |
| session_stats | sessionId, data | Analytics cache |
| audit_logs | actor, action, target, ip, at, metadata | Append-only |

**Socket.IO events (full list with payloads in `docs/SOCKET-EVENTS.md`):**

| Event | Direction | What it does |
| --- | --- | --- |
| `live:watch` / `live:unwatch` | teacher → server | Open the live view; returns a snapshot of the session and roster |
| `session:start` / `pause` / `resume` / `end` | teacher → server | Live commands; the server updates deadlines |
| `roster:update` | server → teacher | Batched roster rows and counts, at most once a second |
| `session:started` / `paused` / `resumed` / `ended` | server → students + teacher | Lifecycle with `endsAt` and `serverNow` |
| `lobby:count` | server → students | "38 students waiting" |
| `attempt:watch` | student → server | Resync status and clock on every connect |
| `answer:save` | student → server | Autosave one answer (ack = saved) |
| `clock:ping` | client → server | Server time offset |
| `integrity:event` | student → server | Monitoring signal |
| `attempt:submitted` | server → student | Final score; moves every tab to the result |
| `participant:replaced` | server → student | Continued on another device, or in a newer tab or device in Strict |
| `import:progress` / `import:done` | server → teacher | Import processing steps |

Join and submit are REST calls, so they work even when WebSockets are blocked.

## Security

OWASP ASVS Level 2 from milestone 1. Argon2id passwords, short-lived access tokens in memory, rotating HttpOnly refresh cookies, email verification, rate limits and lockouts, ownership checks in every query, strict zod validation, answer secrecy, sandboxed import processing, private storage with short-lived signed URLs, CSP and security headers, audit log, minimal student data (a name). Full detail: `docs/SECURITY.md`.

## Build plan

Each milestone ends with something a teacher can use, and every screen must match the mockups in both themes and on a phone. Each milestone is one branch and one pull request, with one commit per feature: plan → tests → code → commit. When the milestone is done: `/code-review` and `/security-review` → Sadibou tries it as a teacher and as a student on a phone → merge.

0. **Setup (day 1).** Monorepo per `docs/FOLDER-STRUCTURE.md`, `CLAUDE.md`, Docker Compose (Postgres, Redis), CI, env validation, Prisma schema and seed, design tokens, fonts, Logo, app shell, theme.
1. **Foundations (days 1–3).** Homepage, auth (sign up, verify, sign in, Google, forgot/reset), dashboard shell with empty states, settings profile tab, security headers, logging, Sentry, health.
2. **Core exam engine (days 3–7).** Create exam, builder with all three question types, validation and Publish checklist, preview, publish (scheduled mode first), join page, student exam with autosave, server timer, 1-minute sound, auto-submit, idempotent submit, score screen, grading.
3. **Live and scheduled (days 7–10).** Live classroom (lobby, roster rows, start/pause/resume/end), Socket.IO gateway, sessions page, scheduled windows and boot recovery, randomization, error states, offline queue, reconnect banner. **Gate: demo to lecturers and run one real class quiz (~week 2).**
4. **Import and OCR (week 3–4).** Upload to B2, Python worker in the Docker image, processing screen, side-by-side review, flags, approve into exam. **Gate: lecturers use it in their courses.**
5. **Analytics and exports (week 5).** Results tabs, distribution, question stats, submissions list + details pop-up, Excel and PDF exports.
6. **Monitoring and limits (week 6).** Off/Standard/Strict, integrity events and reports, flags in roster and submissions, usage counters, meters, soft blocks, emails, audit log.
7. **Hardening and launch (weeks 7–8).** Load test 150 students per session on the free stack, security pass and fixes (`docs/SECURITY.md` checklist), accessibility pass, backup restore drill, privacy policy and terms, `docs/DEPLOY.md`, production deploy.

## Open questions

These came up while turning the plan and mockups into this spec. Until Sadibou decides, build the default.

| Question | Default in v1 |
| --- | --- |
| The v1 plan has "manual override per answer with reason", but teachers must not see per-question answers. | No override UI. Fix a wrong key by editing and republishing; per-session "accept another answer" regrade is a v1.1 candidate. |
| The v1 plan has "teacher can hold scores until Release"; the settings mockup shows "Show score after submitting · Always on". | Always on (score shown right after submitting). |
| Question banks with tags are in the v1 plan but have no screen in the mockups. | Reuse via **Duplicate an exam**. Add a bank when it's designed. |
| Optional TOTP 2FA for teachers is in the v1 plan but not in the mockups. | Build in milestone 7 as a "Two-step verification" row in Settings › Profile and sign-in, if time allows. |
| Other-device resume needs a teacher action ("Let them continue on another device") not shown in the mockups. | Decided: a row menu item. Built in the live roster in step 3.3, and in the submissions list in step 5.3 (while the session hasn't ended, for students who haven't submitted). |
| Strict mode's "auto-submit after N violations" has no field in the settings mockup. | Decided: a small number field under Strict, empty = never (built in step 2.5, enforced from step 6.1). Students are not told the number. |
| Final product name and domain. | Working name Gradify from `APP_NAME`; links use the Vercel domain until a domain is bought. |
