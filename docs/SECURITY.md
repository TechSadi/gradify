# Gradify security

The security rules Gradify is built to, mapped to the code that enforces them. Baseline: **OWASP ASVS 4.0.3 Level 2** from milestone 1. Product rules are in `docs/SPEC.md`, the design in `docs/ARCHITECTURE.md`, socket permissions and limits in `docs/SOCKET-EVENTS.md`. Update this file in the same change as any security-relevant code.

Milestone 7 ends with a full security pass written up at the bottom of this file (in the same format as the checklist: what was checked, what was fixed, `/security-review` result, accepted risks).

## What we protect, and from whom

| Asset | Why it matters | Main threats |
| --- | --- | --- |
| Answer keys (correct answers, accepted alternatives, explanations) | A leak ruins an exam | Student reading API responses or JS bundles; teacher-to-teacher IDOR; caching |
| Students' answers and scores | Grades must be right and survive disputes | Lost writes, double submits, tampering with time, another student resuming your attempt |
| Exam timing | Fairness | Client clock changes, offline tricks, pausing the tab |
| Teacher accounts | Access to all their exams and results | Credential stuffing, phishing, session theft, password reset abuse |
| Student personal data (a name, monitoring events) | Students may be minors; GDPR-style expectations | Over-collection, leaks through logs, exports or errors |
| The free service itself | No budget for abuse | Spam sign-ups, join-code guessing, malicious uploads, OCR/storage abuse, DoS on a 512 MB instance |

Attackers we design for: a curious or motivated **student** with dev tools; a **teacher** trying to see another teacher's data; an **anonymous internet user** guessing codes, stuffing credentials or uploading bad files. Out of scope for v1: a student using a second device or another person to cheat (monitoring is honest about this), a compromised hosting provider.

## Deployment model

```
REST:      browser ──https──▶ Vercel (Next.js + rewrite /api/*) ──https──▶ Render proxy ──▶ NestJS
Socket.IO: browser ──wss──────────────────────────────────────────────────▶ Render proxy ──▶ Socket.IO
Uploads:   browser ──https PUT (presigned, 5 min)──▶ Backblaze B2 (private)
```

- **REST goes through Vercel's `/api/*` rewrite**, so for the browser the API is same-origin.
  - Cookies are first-party: `gr_refresh` (`HttpOnly; Secure; SameSite=Lax; Path=/api/auth`), `gr_pt_<sessionId>` (`HttpOnly; Secure; SameSite=Lax; Path=/api/student`). A cross-site page can't make the browser send them on a POST, and every state-changing endpoint also requires the `Authorization: Bearer` access token, which a cross-site page can't read. So no CSRF token is needed; the `Origin` header is still checked against `APP_ORIGIN` on every request other than GET, HEAD and OPTIONS as defence in depth (`common/guards/origin.guard.ts`, a global guard after the rate limit). A missing or `null` Origin is refused too (403 `FORBIDDEN`), decided 2026-12-13: browsers always send one on these methods, so only scripts are affected, and they can set it.
  - CORS allows only `APP_ORIGIN`, with credentials.
- **Socket.IO connects straight to Render** (Vercel can't proxy WebSockets). The only credential is the access token in the handshake, never a cookie, so cross-site WebSocket hijacking has nothing to ride on. Socket.IO CORS allows only `APP_ORIGIN`.
- **Direct REST requests to the Render URL** (bypassing Vercel) are refused with 403 `FORBIDDEN`, except `/api/health[/ready]`. `apps/web/src/middleware.ts` adds the header `X-Proxy-Secret` (`PROXY_SECRET`, replacing any value the browser sent) and `common/guards/proxy.guard.ts` checks it before the rate limits. Without this, a caller could invent an `X-Forwarded-For` for every request and never reach a per-IP limit.

## Controls by area

### Authentication (ASVS V2, V3)

| Control | Where |
| --- | --- |
| Argon2id password hashing (`m=19456 KiB, t=2, p=1`), unique salt | `modules/auth/password.ts` |
| Password length 10–128, checked against a bundled top-100k breached list, no composition rules, paste allowed | `packages/shared/src/schemas/auth.ts`, `modules/auth/breached.ts` |
| Email verification (6-digit code from `crypto.randomInt`, stored as an HMAC-SHA256 keyed from `JWT_SECRET`, compared in constant time, 15 min, 5 tries counted atomically, 60 s resend cooldown) before any exam action (`VerifiedEmailGuard`) | `modules/auth/verify.ts` |
| Same error for unknown email, wrong password and Google-only accounts (`INVALID_CREDENTIALS`); forgot-password always 204 | `modules/auth/auth.service.ts` |
| Account lockout: 5 failed sign-ins (or wrong current passwords on password change) per account per 15 min → 15 min lock, ended early by a password reset; per-IP limits on top (see Rate limits) | `modules/auth/lockout.ts` (Redis) |
| Access JWT: HS256 only (algorithm pinned), 15 min, `typ` claim separates teacher and student tokens, `sv` claim checked against `users.sessionVersion` | `modules/auth/tokens.ts`, `realtime/socketAuth.ts` |
| Access token kept in memory only on the web (never localStorage) | `apps/web/src/lib/auth/` |
| Refresh token: 32 random bytes, stored as SHA-256, rotated on every use, reuse (later than 10 s after the first use) revokes the family, sign-out ends the family, 30 days persistent / 12 h otherwise | `modules/auth/refresh.ts` |
| Password reset: 32-byte token in the URL **fragment** (`#token=`, never sent to servers or logged; the page removes it from the address bar once read), stored hashed, 30 min, single use, only the newest link works; on reset all sessions end | `modules/auth/reset.ts`, `apps/web/src/features/auth/ResetPasswordScreen.tsx` |
| Google: authorization code + PKCE (S256) + `state` + `nonce`, kept in a one-use HttpOnly cookie (10 min); ID token checked for RS256 signature, `iss`, `aud`, `exp`, `nonce`, `email_verified`; matches by Google `sub` first, then by the email Google verified. An account with that email that was never verified loses its password and every session (open sockets too) when Google links it (pre-registration takeover). Failures redirect to `/signin?error=google` and log only a reason, never the code or token | `modules/auth/google/` |
| Sign out of all devices; session ends on password change/reset and account deletion. A socket's token is checked only when it connects, so each of these (and Google taking over an unverified account) also closes the teacher's open sockets, once the change is committed; connecting again with the old token gets `UNAUTHENTICATED`. A sign-in or password change that checked the old password while a reset was being saved is refused | `users.sessionVersion` (deletion removes the user and its tokens); `SocketHub.disconnectTeacher` in `realtime/socketHub.ts`; `updateIfPasswordUnchanged` in `modules/auth/auth.service.ts` |
| Linking Google from Settings: started by a Bearer request, and the callback checks that this browser's refresh cookie belongs to the teacher named in `gr_oauth`, so a forged cookie can't attach someone's Google account to another teacher. Disconnect is refused for an account without a password, which could no longer sign in | `modules/auth/google/` |
| Account deletion re-checks the password (sign-in lockout applies) and the typed email; Google-only accounts confirm with the email alone | `modules/users/users.service.ts` |
| Optional TOTP 2FA for teachers | Milestone 7 if time allows (SPEC › Open questions) |

### Student (guest) access

| Control | Where |
| --- | --- |
| Participant token: 32 random bytes, stored hashed, cookie scoped to `/api/student`, works until 24 h after the session ends (lookup still describes the session to that browser until then, so the score stays reachable from a new tab); cookie `Max-Age` = scheduled `closesAt` + 24 h, live 48 h from joining | `modules/student/student.service.ts`, `modules/student/access.ts` |
| Student JWT bound to one participant and one session (`sub`, `sid`) and to its participant token (`ph`, the first 16 hex characters of the token's SHA-256); refused with `PARTICIPANT_REPLACED` once another device takes the participant over | `realtime/socketAuth.ts`, `StudentGuard` |
| Name uniqueness per session (normalized) so typing someone else's name can't resume their attempt; other-device resume only after the teacher allows it for 10 min, once: the window closes when it is used, or when the student joins again on the device they had. While a window is open in a session, lookup also describes that session to newcomers it would otherwise refuse (late joining off, or full); join still decides by the name | `participants.nameKey`, `rejoinAllowedUntil` |
| Join codes: 6 digits from `crypto.randomInt`, valid only while the session isn't ended, trivial codes skipped | `lib/ids.ts` |
| Code guessing: `POST /api/student/lookup` and `/api/student/join` share one per-IP budget (10/min, 50/hour), counted before the body is validated; every lookup and join takes at least 150 ms, found or not, so timing doesn't tell which codes exist; global anomaly alarm (more than 200 wrong codes/min across all IPs → join flagged for 15 min and a `warn` security log). For now the flag is detection only: a CAPTCHA on join while flagged (Cloudflare Turnstile) comes later, and the web CSP must then allow `https://challenges.cloudflare.com` in `script-src` and `frame-src` | `modules/student/join.guard.ts` |
| 150-student cap enforced in the join transaction (`SELECT … FOR UPDATE` on the session row) | `modules/student` |

### Authorization (ASVS V4)

- **Ownership in the query:** every teacher read/write filters `where: { id, ownerId: user.id }` (or joins through an owned parent). A miss is `404 NOT_FOUND`, never `403`. There is no "admin" role in v1.
- **Student scope:** student endpoints and socket handlers take the participant and session **from the token only**, never from the payload, and every query filters by them.
- **Socket permissions** are checked from the database on every command (owner of the session, owner of the attempt), never cached from the handshake.
- **Teachers never receive per-question student answers** (decided). No endpoint, export or socket event returns `answers.response` to a teacher. Analytics return aggregates only.
- **Authorization matrix test:** `apps/api/test/integration/authz.int-spec.ts` creates teacher A, teacher B, student X (session of A) and student Y, then calls **every** route and socket event as each identity and asserts the expected 200/404/401. A new route without a matrix entry fails CI, and so does a socket event registered in the gateway (`RealtimeGateway.events`) without an entry in its socket table. So far it covers `/api/exams` and its questions (step 2.2), `/api/dashboard` (step 2.3), the student routes (lookup, join, token, `POST /api/student/attempt/start`, `GET /api/student/attempt`, and from step 2.9 `POST /api/student/attempt/submit` and `GET /api/student/attempt/result`; the attempt routes answer 401 to no token or a teacher token, and student Y never gets student X's attempt) and the socket events `attempt:watch`, `answer:save` and `clock:ping` (step 2.7: as student X, student Y of the same session, the owner and another teacher; another student's attempt → `NOT_FOUND`, a teacher socket on a student event → `FORBIDDEN`, and only student X's save reaches the database) and `live:watch` and `live:unwatch` (step 3.1: the owner gets the snapshot, another teacher `NOT_FOUND`, a student socket `FORBIDDEN`), and `/api/sessions` (step 3.4: `GET /api/sessions` and `POST /api/sessions/:id/duplicate`; session-id routes use the owner's own session fixture, and another teacher's session answers 404 `NOT_FOUND` with nothing created), and the results routes `GET /api/sessions/:id/results` (step 5.1), `GET /api/sessions/:id/students` and `GET /api/sessions/:id/trends` (step 5.2: owner 200, another teacher 404, no token 401), and the socket event `integrity:event` (step 6.1: only student X's event reaches the database), and `GET /api/sessions/:id/participants/:pid` (step 5.3: the owner's fixture gets a participant to fill `:pid`; owner 200, another teacher 404, no token 401, and a participant of another teacher's session asked through the owner's own session is 404). Step 5.2 adds the test **"per-student per-question answers: no teacher route or socket snapshot exposes them"**: it seeds a session whose student typed a unique wrong blank answer (one student only, so below the 2-student threshold for most common wrong answer), calls every registered teacher GET route as the session's owner, and the `live:watch` snapshot, and asserts that the typed text never appears and that no object in any body pairs a student identity (`participantId`, `name`) with a per-question key (`questionId`, `response`, `isCorrect`, `pointsAwarded`, `timeSpentMs`, `answers`); a new teacher route is checked automatically. Since step 5.3 it calls `participants/:pid` with the id of the student who typed the sentinel, and expects 200 with neither the sentinel nor a pairing in the body. Widen it with each new teacher or student route and socket event.
- Verified email required for every teacher route (`VerifiedEmailGuard`, global) except `GET /api/users/me`, `verify-email[/resend]` and `signout-all` (`@AllowUnverified`).

### Answer secrecy and exam integrity

| Control | Where |
| --- | --- |
| Student question payload built by one serializer copying `id, number, type, stem, points, options` only; a test fails if a field is added. The teacher's preview uses the same function | `packages/shared/src/exam/studentQuestion.ts` |
| The student's attempt (`toStudentAttempt`) and session info (`toStudentSessionInfo`) have one builder each; a snapshot test pins the attempt payload and another fails if any answer-key field (`correct`, `accepted`, `matchRules`, `explanation`, `source`) appears at any depth; `studentAttemptSchema` is strict at every level. The result (`toAttemptResult`, `attemptResultSchema`, strict) carries only `attemptId`, `reason`, `score`, `maxScore`, `percent` | `modules/student/student.serializer.ts` |
| Grading runs only on the server against the frozen version | `modules/grading` |
| Option ids are opaque (`o1`…), not the correct index; shuffled per attempt | `packages/shared/src/exam/shuffle.ts` |
| Student pages and API responses: `Cache-Control: no-store`; no answer data in URLs | `common/interceptors/noStore.ts` |
| Server-authoritative deadlines; saves after `deadlineAt + graceSec` refused; pause handled server-side (saves and the student's submit are refused while paused) | `modules/attempts`, `realtime/deadlineScheduler.ts` |
| Idempotent submit (`submitKey`, per-attempt `keyedLock` + `SELECT … FOR UPDATE`; the server picks the reason from its own clock); autosave guarded by `clientSeq` | `attempts.service.finalize`, `saveAnswer` |
| Immutable versions and append-only audit log enforced by DB triggers | `prisma/migrations/0002_append_only` |
| Monitoring is evidence, not a verdict; students are told the exam is monitored before starting (Start screen, live lobby) and during it. The auto-submit limit is not told to them | `features/exam/monitoring`, copy in DESIGN-NOTES |
| Monitoring events are checked and counted on the server: this participant's attempt only, rate limited, at most 500 rows per attempt, once per event under the attempt's lock, and only the server submits at the Strict limit | `modules/integrity` |

### Input validation and output encoding (ASVS V5)

- Every REST body, query and param, and every socket payload, is validated with the shared **strict** zod schema (unknown keys rejected, lengths and enums bounded) before any handler runs.
- Prisma parameterises all queries. Raw SQL (`$queryRaw`) is allowed only with tagged templates, never string concatenation; Semgrep rule enforces it.
- Rich text: question stems allow a small Markdown subset (bold, italic, code, line breaks). Rendered with `react-markdown` + `rehype-sanitize`, no raw HTML, no images or links in v1. Nothing uses `dangerouslySetInnerHTML`.
- Names (teacher, student, exam titles) render as React text. Excel exports give every text cell that starts with `=`, `+`, `-`, `@`, a tab or a carriage return a literal leading `'` (`modules/exports/xlsx/escapeCell.ts`), so Excel shows it and never evaluates it; numbers and dates are never escaped. PDF exports (pdfmake, `modules/exports/pdf/engine.ts`) draw text, never HTML, and can reach nothing outside the process: the `http` and `https` URL protocols are unregistered, the URL policy allows only the bundled fonts (Plus Jakarta Sans, base64 in the build, loaded through a private `gradify-font://` scheme) and local file access is refused, so an exam title or a student name can never make the server fetch a URL or read a file.
- Open redirects: `next=` parameters go through `safeNextPath` in `packages/shared` (relative paths only, no `//`, no `\`, no control characters, at most 2048 characters; anything else becomes `/dashboard`).
- Auth forms keep their submit button disabled until React has hydrated, so an early click can't submit the form natively and put the password in the URL.

### File uploads and the import worker (ASVS V12)

| Control | Where |
| --- | --- |
| Presigned PUT only (5 min), signed content type and length, keys generated by the server (never the file's name), private bucket | `lib/storage/presign.ts`, `lib/storage/keys.ts` |
| Bucket CORS allows only `PUT` with `Content-Type` from `APP_ORIGIN` and `http://localhost:3000` (set with `pnpm storage:cors`); the browser's PUT carries no cookie or token | `lib/storage/cors.ts`, `features/import/useUpload.ts` |
| `POST /api/imports` accepts only a key under the caller's own `imports/<userId>/` prefix, for an exam they own, used by no other job | `modules/imports/imports.service.ts` |
| After upload: size ≤ 20 MB re-checked with HEAD; magic bytes (`%PDF-`, or ZIP with `word/document.xml` and no macros `vbaProject.bin`); SHA-256 recorded; otherwise every version deleted, then `IMPORT_FILE_INVALID`. The presigned PUT outlives the check, so the job runner and the page renderer hash every download again and refuse a file whose SHA-256 differs from the recorded one (`IMPORT_FILE_INVALID` / `IMPORT_PAGE_UNAVAILABLE`) | `modules/imports/inspect.ts`, `modules/jobs/jobRunner.ts`, `modules/imports/importPages.service.ts` |
| DOCX zip-bomb guard: total uncompressed size ≤ 100 MB, ≤ 1,000 entries | `modules/imports/inspect.ts` |
| Processing in a child process, never through a shell: `python -I` (isolated mode: no `PYTHON*` variables, user site-packages or working directory on `sys.path`); an environment allow-list with nothing inherited (`PATH`, `LANG`, `PYTHONUNBUFFERED`, `PYTHONDONTWRITEBYTECODE`, `OMP_THREAD_LIMIT=1`, `TMPDIR`/`TEMP`/`TMP` = the job's temp dir, `SYSTEMROOT` on Windows), so no secrets, no DB URL and no storage keys; a fresh temp dir as `cwd`, deleted afterwards; non-root user that can't write to the code or the venv; on Linux `prlimit` caps memory (`IMPORT_MAX_MEMORY_KB`, ≈ 300 MB address space) and CPU (240 s); its own process group, killed as a whole after 5 min wall clock, past 64 MB of stdout in a run or 16 MB on one line, on invalid output or on shutdown; every stdout line validated with zod (`importWorkerLineSchema`) before anything reads it, nothing accepted after the done or error line. The limits are Linux only: elsewhere (local development) the worker runs without memory and CPU limits and a warning is logged once; production is the Linux image | `lib/importProcess.ts` |
| PDF JavaScript, embedded files and links are never executed or followed (PyMuPDF text/image extraction only) | `workers/import` |
| Originals only downloadable by their owner via 10-min signed URLs with `Content-Disposition: attachment`; deleted 30 days after upload, or with their exam | `modules/imports`, `modules/exams`, B2 lifecycle |
| Uploads that never became a job count towards the storage limit and are deleted (every version) after 1 hour, on the teacher's next upload URL; `POST /api/imports` refuses an upload older than 30 minutes | `modules/imports/imports.service.ts` |
| Page images for the review (step 4.5): rendered by the worker on demand (`--render-page`) in the same sandbox, 20 s wall clock, one render at a time in the process; the output must carry the PNG signature and be at most 20 MB before it is stored, and only the worker's error code is logged, never its stderr. Signed URLs only for the job's owner (job and exam), 10 min, `Content-Disposition: inline` (server-made PNGs only; uploads stay attachments); DOCX, skipped or out-of-range pages are refused | `modules/imports/importPages.service.ts`, `pageRenderer.ts` |
| Review endpoints carry correct answers: teacher and owner only (404 otherwise), `Cache-Control: no-store`, every body validated with zod (`importDraftUpdateSchema`, then `draftQuestionSchema`); edits and add-to-exam lock the job row, and add-to-exam re-checks every draft and the questions limit in one transaction | `modules/imports/importReview.service.ts` |
| Monthly OCR and storage caps | `modules/limits` |
| Malware scanning (ClamAV) | **Not on the free tier** (needs ~1 GB RAM). See Accepted risks |

### Transport, headers and browser hardening (ASVS V9, V14)

- HTTPS only. HSTS `max-age=63072000; includeSubDomains` (preload once a real domain is used).
- Web (`apps/web/src/lib/securityHeaders.ts`, sent by `next.config.ts` on every path except `/api/*`, which carries the API's own headers through the rewrite): HSTS as above, `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY` (for browsers older than `frame-ancestors`), `Referrer-Policy: strict-origin-when-cross-origin`, `Permissions-Policy: camera=(), microphone=(), geolocation=(), fullscreen=(self)`, `Cross-Origin-Opener-Policy: same-origin` (Google sign-in is a redirect, not a popup), no `X-Powered-By`, and the **CSP** below. Fonts are self-hosted by `next/font`, so no Google Fonts origin.
  - **Enforced** since step 1.8 (no report-only policy): `default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob: https://*.backblazeb2.com; font-src 'self'; connect-src 'self' <SOCKET_URL> wss://<socket-host> https://*.backblazeb2.com [<Sentry DSN origin>]; object-src 'none'; base-uri 'self'; form-action 'self' https://accounts.google.com; frame-ancestors 'none'`. Development adds `'unsafe-eval'`, which Next.js needs there. zod runs with `jitless` in the web app (`src/config.ts`), because its check for `new Function` would break this policy. The Sentry origin is the host of `NEXT_PUBLIC_SENTRY_DSN`, and only when it is set. `e2e/tests/security.spec.ts` opens the existing pages in Chromium and WebKit and fails on any violation.
  - **Before launch (milestone 7):** replace `'unsafe-inline'` in `script-src` (Next.js and next-themes add inline scripts). A nonce has to change on every request, so it comes from `middleware.ts`, not `next.config.ts`, and makes pages dynamic; hashes keep the public pages static. Pick one then.
- API (`app.setup.ts`): `helmet` with a CSP for a JSON API, `default-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`, `X-Frame-Options: DENY` and the HSTS value above; helmet's other defaults stay (`nosniff`, `Referrer-Policy: no-referrer`, `Cross-Origin-Opener-Policy` and `Cross-Origin-Resource-Policy: same-origin`, `Origin-Agent-Cluster`, `X-DNS-Prefetch-Control: off`, `X-Permitted-Cross-Domain-Policies: none`). `x-powered-by` off, JSON only, body limit 256 kB.
- Cookies: `gr_refresh` and `gr_pt_<sessionId>` are `Secure; HttpOnly; SameSite=Lax` with a narrow `Path`. The signed-in hint `gr_si` is `Secure; SameSite=Lax; Path=/` and not HttpOnly; it holds no secret and grants nothing, so it has no `__Host-` prefix (decided). `Secure` follows `APP_URL`: always on in production (https is enforced by `env.ts`), off for local `http://localhost`, where WebKit would drop the cookies (decided 2026-12-12).

### Rate limits

REST limits use a sliding window keyed by IP (`req.ip`, from `TRUST_PROXY_HOPS`; trustworthy because `ProxyGuard` only lets the web app's proxy through) and, where noted, by account. Route limits and the sign-in lockout count in Upstash Redis (`lib/redis.ts`, ioredis over `rediss://`, one script call per check), with a memory fallback when `REDIS_URL` is unset or Redis fails (connect timeout 3 s, command timeout 2.5 s, `REDIS_TIMEOUTS`: long enough for Upstash over TLS, since a script that timed out here may still run there and the hit would then count in both stores). The global per-IP limit counts in memory only (single instance; keeps ordinary requests off the Upstash budget), and `/api/health` is exempt from it. Store keys hold a SHA-256 of the IP or email, never the value. A refused request gets 429 `RATE_LIMITED` with `Retry-After`. Socket limits are in `docs/SOCKET-EVENTS.md`.

| Endpoint | Limit |
| --- | --- |
| Global per IP (everything but `/api/health`, in memory) | 300 / min |
| `POST /api/auth/signup` | 5 / hour / IP |
| `POST /api/auth/signin` | 10 / min / IP, plus account lockout (5 failures / 15 min) |
| `GET /api/auth/google/start`, `POST /api/auth/google/link` | 20 / min / IP each (the callback needs the cookie these set, so this bounds it too). A refused start is a browser navigation, so it redirects to `/signin?error=google` instead of answering 429 (`modules/auth/google/googleStart.filter.ts`) |
| `DELETE /api/users/me` | 5 / 15 min / IP, plus the account lockout on wrong passwords |
| `POST /api/auth/password/forgot` | 5 / hour / IP, 3 / hour / email (counted for every email, with or without an account, in `PasswordResetService`) |
| `POST /api/auth/verify-email[/resend]` | 10 / 15 min / account, both together (counted in `EmailVerificationService`, since the guard runs before sign-in is known); resend 60 s cooldown |
| `POST /api/student/lookup` and `POST /api/student/join` | 10 / min and 50 / hour / IP, both together (invalid bodies count too); more than 200 wrong codes / min across all IPs flags join for 15 min (detection and `warn` log only until Turnstile is added) |
| `POST /api/student/attempt/submit` | 10 / min / participant (idempotent anyway) |
| `GET /api/student/attempt/result` | 30 / min / participant |
| `POST /api/imports` and `POST /api/imports/:id/retry` (imports started) | 10 / hour / teacher, both together |
| `POST /api/imports/upload-url` | 30 / hour / teacher, apart from imports (an upload URL starts nothing; storage limits bound what it can store) |
| `GET /api/imports/:id/pages/:n` (page images; every call, cached or not) | 120 / hour / teacher |
| Exports (`GET /api/sessions/:id/export.xlsx` and `.pdf`) | 10 / min / teacher, every format together (one `exports` bucket shared by `.xlsx` and `.pdf`, counted before the ownership check) |
| Publish (`POST /api/exams/:id/publish`) and Run again (`POST /api/sessions/:id/duplicate`) | 30 / hour / teacher, both together (one `publish` bucket; Run again counts before its ownership check, step 3.4) |

Upstash budget: about 2 commands per limited request. Autosave and other socket traffic never touch Redis, so 500K commands a month covers hundreds of sessions.

### Privacy and data protection (ASVS V8)

- Collect the minimum. Students: a display name, monitoring events (if on), a hashed IP (HMAC) and a short user-agent string for abuse detection only. No tracking, no analytics cookies, no ads.
- **Several devices in one attempt** (step 6.1, `modules/integrity/devices.service.ts`): the user agents and IP addresses of a student's open sockets are compared in memory. A `multiple_devices` row stores only which of the two differed and one HMAC of the pair (`IP_HASH_SECRET`), never an address or a user agent. The IP comes from `X-Forwarded-For` counted from the right (`lib/clientIp.ts`), as `req.ip` does: by `TRUST_PROXY_HOPS`, less one when `PROXY_SECRET` is set, because sockets skip the web app's proxy. So an entry the client made up isn't used.
- Teachers: name, email, optional title/school/photo.
- **Unsent answers on the student's device** (step 3.7, `features/exam/offlineQueue.ts`): answers the server hasn't acknowledged yet are kept in IndexedDB (`exam-answers`), so a closed tab loses none: attempt and question ids, the student's own response, `clientSeq` and the time. Never a name, a token, a correct answer or any other answer key. An answer is removed once the server has saved it, and the attempt's whole queue when it is finalized or the student goes to the result page. A tab that was replaced (`participant:replaced`) removes the answers it holds, not those of another tab in the same browser. If the exam is never opened again on that device, its entries stay until the next exam opened there, which deletes everything older than 7 days. The same answers are in `sessionStorage` until the tab closes.
- **Unsent monitoring events on the student's device** (step 6.1, `features/exam/monitoring/integrityQueue.ts`; never with Off): one `localStorage` key per event, `gr_ie_<attemptId>_<type>_<at>`, holding the attempt id, the type, the time and the duration. Never a name, a token or an answer. An event is removed once the server has answered it, and the attempt's events when it is submitted while the exam is open. If the exam isn't opened again on that device, they stay until the next monitored exam opened there, which deletes everything older than 7 days. In Strict, `gr_fu_<attemptId>` in `sessionStorage` notes that the server was told about missing full screen, until the tab closes.
- Logs redact `Authorization`, `Cookie`, `Set-Cookie`, `password`, `token`, `code`, answer `response` fields, and never include student names (participant ids only). The field list is `apps/api/src/lib/redaction.ts`, shared by the logger and Sentry; `app.setup.spec.ts` logs a real request carrying a password and a cookie and checks neither appears.
- Sentry (off without a DSN) collects nothing about requests or users: Sentry 11 replaced `sendDefaultPii: false` with `dataCollection`, and every category is off (`SENTRY_DATA_COLLECTION` in `packages/shared`, checked against Sentry's `ExhaustiveDataCollection` type, so an SDK update that adds a category fails the build). `beforeSend` also scrubs: API events keep only the method, the route template and the user or participant id; web events keep only the page address; query strings and URL fragments are stripped everywhere, breadcrumbs included.
- Retention: attempts and results 12 months (free), import originals 30 days, audit logs 12 months; expired refresh tokens, email codes and password resets are deleted too. `MaintenanceService` does this (not the import originals, which a B2 lifecycle rule deletes) in small batches while the app is in use, so a row can outlive its limit for a while (ARCHITECTURE.md › Background work).
- Account deletion deletes everything the teacher owns, including students' attempts in their sessions and files in B2 (every version: a plain S3 delete on B2 only hides the file).
- Privacy policy and terms (milestone 7) written for GDPR-style expectations and for the possibility that students are minors.
- Results history export for teachers = the Excel export.

### Logging, monitoring and audit (ASVS V7)

- Append-only `audit_logs` for sign-ins (and failures), password resets, sign-out of all devices, publishing, exam deletion, session create/start/pause/resume/end, rejoin permissions, submits, exports, account deletion. Only `AuditService` writes them. Rows never hold emails, join codes, student names or answers; only `auth.*` rows hold an IP and user agent. Details: ARCHITECTURE.md › Audit log.
- Sentry alerts on new error types; UptimeRobot alerts when `/api/health` fails.
- Security events (lockouts, refresh-token reuse, join anomaly trigger) are logged at `warn` with a `security: true` field.

### Secrets and supply chain (ASVS V10, V14)

- Secrets only in env vars (Render, Vercel, GitHub environments), read only in `config/env.ts`; production refuses example values and non-https origins. `.env` is gitignored; GitHub secret scanning and push protection on.
- Least-privilege credentials: B2 application key limited to the uploads bucket (a separate write-only key for backups); Neon role for the app without superuser; Resend key with sending only.
- Dependencies pinned with `pnpm-lock.yaml` and `uv.lock`/`requirements.txt` hashes; Dependabot weekly; `pnpm audit --prod` and `pip-audit` in CI (high/critical fails the build).
- **pnpm overrides** (`pnpm-workspace.yaml`), each scoped to one parent and pinned exactly, with the reason next to it; drop each once the parent depends on a fixed version. `'next>postcss'` (Next.js 15 pins a postcss with known vulnerabilities). Step 5.4: `'exceljs>unzipper': 0.12.5` clears a high Zip Slip advisory (GHSA-2756-j7rr-9464, unzipper ≤ 0.12.4) and `'exceljs>uuid': 11.1.1` a moderate one (GHSA-w5hq-g745-h8pq); exceljs 4.4.0, the latest release, pins unzipper ^0.10.11 and uuid ^8.3.0. Neither flaw is reachable (exceljs uses unzipper only in its streaming reader, and the exports only write workbooks), but `pnpm audit --prod` stays clean.
- CI runs Semgrep (`p/owasp-top-ten`, `p/typescript`, `p/nestjs` and custom rules: no `$queryRawUnsafe`, no `dangerouslySetInnerHTML`, no `process.env` outside config).
- Docker image: slim base, non-root user, no build tools in the final stage.

### Availability and abuse on the free tier

- Cloudflare in front once a domain is bought (DNS, WAF managed rules, bot fight mode).
- Body and payload limits (256 kB REST, 64 KB socket), max sockets per identity, per-event rate limits.
- Import concurrency 1 and OCR page caps protect memory; exports are streamed.
- A running exam never fails because of a usage limit.
- Nightly encrypted backups to B2, monthly restore drill; Neon's 6 h restore window covers mistakes in between.

## Checklist (fill in during the milestone 7 pass)

| Area | Status | Where / notes |
| --- | --- | --- |
| Every REST body, query and param validated with strict zod | ☐ | |
| Every socket payload validated before the handler | ☐ | |
| Auth guard on every non-public route; verified-email guard on exam routes | ☐ | |
| Authorization matrix test covers every route and socket event | ☐ | |
| Student payloads contain no answer-key fields (serializer snapshot) | ☐ | |
| Teachers can't fetch per-question student answers anywhere | ☑ | Step 5.2: `authz.int-spec.ts`, "per-student per-question answers" (every teacher GET route and the `live:watch` snapshot; step 5.3 adds `participants/:pid` with the real participant) |
| Deadlines enforced server-side incl. pause/resume and restarts | ☐ | |
| Idempotent submit under concurrent requests | ☐ | |
| Refresh rotation + reuse detection | ☐ | |
| Lockout and rate limits (auth, join, imports, exports) | ☐ | |
| Join-code brute-force protection + Turnstile fallback | ☐ | |
| Upload checks (size, magic bytes, zip limits) and sandboxed worker | ☐ | |
| CSP, HSTS and other headers on web and API | ☐ | |
| CORS and Origin checks | ☐ | |
| Logs and Sentry free of secrets and student names | ☐ | |
| Secrets only from env; production refuses example values | ☐ | |
| Dependency audit clean (or accepted below) | ☐ | |
| `/security-review` run over the whole branch; findings fixed | ☐ | |
| OWASP ZAP baseline scan on staging | ☐ | |
| Backup restore drill done | ☐ | |
| External penetration test before public launch (not before the lecturer pilot) | ☐ | |

## Accepted risks (v1, free tier)

| Risk | Why accepted | Mitigation / when it changes |
| --- | --- | --- |
| No malware scanning of uploads | ClamAV doesn't fit in 512 MB | Files are never served to students or executed; parsed in a sandboxed child process; only the owner can download their own file. Add ClamAV when the worker moves to its own paid service. |
| A student can use a second device, a phone or another person | Browser monitoring can't see outside the tab, and its events come from the student's own browser, so someone with dev tools can stop them | Stated honestly in the product ("Flags are signals, not proof" on the live roster, the submissions list and the details pop-up). Webcam/AI proctoring is a Pro idea. |
| Fullscreen can't be enforced on iOS Safari | No Fullscreen API for pages | The exam goes on without it, with a notice to the student, and `fullscreen_unsupported` is stored. The teacher sees a grey "No full screen" on the live roster and in the submissions list while the student has no flags, and always a line in the details pop-up. It is not a flag. `multiple_devices` is one: it counts and shows as "Another device" (step 6.2). |
| In-memory socket rate limits and presence reset on restart | Single instance, free tier | Restarts are rare; DB holds all exam state. Moves to Redis with scale-out. |
| Render cold start (~1 min) if the keep-awake ping fails | Free tier | Teachers open the app 2 minutes early; UptimeRobot alert. |
| 6-digit join codes are guessable in principle | Short codes are the product (typed on phones) | Rate limits, anomaly CAPTCHA, codes die when sessions end, name step + teacher sees every joiner in the roster. |
| No 2FA at launch | Not in the designs yet | Strong password rules, lockout, Google sign-in available; TOTP planned. |

## Security pass results

_Written at the end of milestone 7: date, scope, method, findings fixed, `/security-review` output summary, dependency audit, remaining accepted risks._
