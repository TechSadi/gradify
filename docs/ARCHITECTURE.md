# Gradify architecture

How the pieces fit together. The product rules come from `docs/SPEC.md`; this file explains how the code implements them. The UI lives in `docs/design/DESIGN-NOTES.md`, real-time events in `docs/SOCKET-EVENTS.md`, security controls in `docs/SECURITY.md`. Keep this file up to date **in the same change** as the code it describes. If this file and the code disagree, fix one of them before merging.

This is the target design for v1, written before the code. Where a section says "decided", Claude Code builds it that way; where it says "default", Claude Code may adjust it with a note in `docs/decisions/`.

---

## At a glance

```
                         ┌──────────────────────── Cloudflare DNS (when a domain is bought) ───────────────────────┐
Teacher / student browser│                                                                                          │
   │  https  (pages, /api/* REST, file downloads)                                                                    │
   ├──────────────▶ Vercel (Next.js app, apps/web) ── rewrite /api/* ──▶ Render web service (Docker, apps/api) ──▶ Neon Postgres
   │                                                                     │  NestJS: REST + Socket.IO + job runner     │
   │  wss  (Socket.IO, straight to Render; Vercel can't proxy WebSockets)│  + deadline scheduler                      ├─▶ Upstash Redis (rate limits)
   └──────────────────────────────────────────────────────────────────▶ │  spawns: python -m gradify_import (per job) ├─▶ Backblaze B2 (uploads, backups)
   │  https PUT (presigned, uploads only)                                                                            └─▶ Resend (email, HTTPS API)
   └──────────────▶ Backblaze B2
```

- **One TypeScript codebase**, one database, one backend process. A small Python program handles document import and OCR, started as a child process per job.
- **The server owns the clock, the answers and the grade.** Clients display; they never decide.
- **Students never receive correct answers**, accepted alternatives, match rules or explanations. The API strips them before anything leaves the server.
- **Published exams are immutable.** Every attempt points at the exact `ExamVersion` it was taken on.
- **Nothing important lives only in memory.** Session state, deadlines and answers live in Postgres, so a Render restart loses nothing; clients reconnect and continue. Memory holds only caches that can be rebuilt (presence, rate-limit windows, scheduled timeouts).

---

## Workspaces

One pnpm monorepo with Turborepo, TypeScript everywhere except the import worker. Layout in `docs/FOLDER-STRUCTURE.md`.

| Workspace | Owns | Does not own |
| --- | --- | --- |
| `packages/shared` | zod schemas for every request, response and socket payload; shared types (`ExamDTO`, `StudentQuestion`, `RosterRow`…); Socket.IO event names and payload types (`events.ts`); error codes; constants (`MAX_STUDENTS_PER_SESSION = 150`, `JOIN_CODE_LENGTH = 6`, `AUTOSAVE_DEBOUNCE_MS`…); free-plan limits (`plans.ts`); pure grading and shuffle functions used by tests on both sides. Ships TypeScript source, no build step. | Runtime behaviour that talks to the network, the database or the DOM. |
| `apps/api` | NestJS 11 on Node 22: REST API, Socket.IO gateway, auth, permissions, publishing, sessions, attempts, grading, analytics, exports, import orchestration, limits, audit log, email, the job runner and the deadline scheduler. Prisma for Postgres. | UI. It never trusts timing, scores or permissions sent by a client. |
| `apps/web` | Next.js 15 (App Router, React 19): every screen in DESIGN-NOTES, routing, TanStack Query cache for REST data, the socket client, the offline answer queue, theme, sound. Draws countdowns locally from server deadlines. | Business rules. It can hide a button, but the API decides. |
| `workers/import` | Python (3.12 or newer) program `gradify_import`: reads one PDF/DOCX from a local temp path, extracts text (OCR when a page has no text layer), splits it into question drafts with confidence and flags, prints JSON to stdout. | The database, the network, storage credentials. It sees one file and returns JSON, nothing else. |
| `e2e` | Playwright end-to-end tests (own workspace package). | App code. |

If a type, schema, event name or constant is needed on both sides, it lives in `packages/shared`. It is never copied.

---

## Production topology (free tiers)

Decided 2026-12-09: the first launch runs entirely on free tiers. Move to paid hosting before charging for Pro (Vercel Hobby is for non-commercial use).

| Piece | Service | Free allowance (checked 2026-12-09) | What it means for the code |
| --- | --- | --- | --- |
| Web app | Vercel Hobby | Generous for a pilot; non-commercial only | Static and server-rendered pages. `/api/*` is rewritten to Render (`apps/web/next.config.ts` `rewrites()`), so cookies are first-party on the Vercel domain. WebSockets are **not** proxied. |
| API + realtime + jobs + import | **One** Render free web service (Docker) | 512 MB RAM, fractional CPU, 750 instance-hours per workspace per month, spins down after 15 min without inbound traffic, ~1 min cold start, ephemeral disk, no outbound SMTP (ports 25/465/587 blocked), one instance only | Everything runs in one container. A second always-on service would exhaust the 750 hours. No local files survive a restart. Email goes through Resend's HTTPS API. |
| Keep-awake | cron-job.org (or UptimeRobot) hitting `GET /api/health` every 10 min | Free | `/api/health` must **not** query Postgres (see Operations), or Neon never sleeps. |
| Database | Neon Free | 100 CU-hours per month (≈ 400 h at the 0.25 CU default), scales to zero after 5 min idle (cannot be disabled), 0.5–1 GB storage per project, 6 h restore history | The DB must be able to sleep when nobody is using Gradify. No idle polling: background loops run only while an exam is open. Cold start on first query after sleep adds ~0.5–1 s. |
| Redis | Upstash Redis Free | 500K commands per month, 250 MB | Used only for auth and join rate limits and lockout counters (a few commands per request). **Not** used for Socket.IO, presence, autosave or job queues. Client: ioredis over `rediss://` (`lib/redis.ts`). If `REDIS_URL` is unset (dev, tests) or Redis fails, the same interface falls back to memory (3 s connect and 2.5 s command timeouts, `REDIS_TIMEOUTS`). |
| Object storage | Backblaze B2 (S3-compatible API) | 10 GB; free egress up to 3x the average stored; upload, download and list calls free (checked 2026-12-11) | Private buckets. Uploads go browser → B2 with a presigned PUT. Nightly DB dumps go here. B2 keeps old versions: a delete without a version ID only hides the file. Code that deletes files must delete every version, and each bucket needs a lifecycle rule that removes hidden files after 1 day. |
| Email | Resend Free | Small daily quota | Verification codes, password reset links, two optional notifications. |
| Errors, uptime | Sentry Free, UptimeRobot Free | Small-team limits | Off when DSN is unset. |

**Capacity target:** 150 concurrent students in one live session (the free-plan cap), load-tested before the first real class. Rules that keep this inside 512 MB: one OCR page at a time, no headless Chromium (PDFs are drawn with `pdfmake`), roster updates batched per second, Socket.IO with `perMessageDeflate: false` and `maxHttpBufferSize: 64 KB`.

**Before a real class (documented for teachers in the help page):** open the dashboard 2 minutes early so the API is awake, and never deploy during an exam.

---

## Request flow: REST

For everything requested once: auth, exams, publishing, joining, results, exports, imports, settings.

```
web (TanStack Query → fetch('/api/...', { credentials: 'include' }))
  → Next.js dev rewrite (local) / Vercel rewrite /api/* (prod)  → Render → NestJS
  → trust proxy (TRUST_PROXY_HOPS) → pino-http logger (X-Request-Id) → helmet → CORS (APP_ORIGIN only)
  → cookie-parser → body limit 256 kB (JSON)
  → ProxyGuard (X-Proxy-Secret = PROXY_SECRET, added by apps/web middleware.ts; health checks are exempt) → global rate limit guard (per IP)
  → OriginGuard (POST/PUT/PATCH/DELETE need Origin = APP_ORIGIN; a missing Origin is refused)
  → AuthGuard (teacher JWT) | StudentGuard (student JWT) | Public
  → controller (modules/<feature>/<feature>.controller.ts)  validates params/query/body with the shared zod schema (ZodValidationPipe)
  → service (<feature>.service.ts)                           business logic + Prisma; never sees req/res
  → serializer (<feature>.serializer.ts)                      copies an explicit list of fields into the response DTO
  → JSON response
Errors at any step → AllExceptionsFilter → { error: { code, message, details? } }   (no stack traces)
```

- Every query that loads teacher-owned data filters by `ownerId = req.user.id` in the `where` clause (never "load by id, then check"). Every student query filters by `participantId` from the student token. A miss is `404 NOT_FOUND`, never `403`, so ids can't be probed.
- Mutating endpoints that matter for disputes write an `audit_logs` row in the same transaction (see Audit log).
- File uploads never pass through Vercel or the API body: see File storage.

---

## Request flow: Socket.IO

For everything live: the live classroom lobby and board, the student exam (autosave, timer sync, monitoring events), import progress for teachers.

```
web: io(NEXT_PUBLIC_SOCKET_URL, { auth: (cb) => cb({ token: <access token> }), transports: ['websocket', 'polling'] })
     (src/lib/socket.ts; dev: http://localhost:4000; prod: straight to Render, because Vercel can't proxy WebSockets)
  → io.use(socketAuth): verify the JWT (teacher or student), set socket.data = { kind, userId | participantId, sessionId? }
  → io.use: cap open sockets per identity (teacher 10, student 3)
  → payloads over 64 KB drop the connection (maxHttpBufferSize)
  → on connection: join private rooms (teacher → `teacher:<userId>`; student → `participant:<id>`, `session:<sessionId>:students`)
  → client emits an event with an ack callback
  → onEvent wrapper (realtime/handler.ts):
       1. per-identity rate limit (every event has one, in memory)
       2. validate payload with the shared zod schema (clientEventSchemas)
       3. wrong kind of identity for the event (teacher vs student) → FORBIDDEN
       4. handler: permission check (owns the session? is this participant's attempt?), call the same service REST uses
       5. ack { ok: true, data } | { ok: false, error: { code, message } }, then broadcast
```

- Plain `socket.io` (no Nest gateway decorators): `RealtimeGateway` (`realtime/gateway.ts`, a provider of `RealtimeModule`) attaches the server to Nest's HTTP server on bootstrap, so `main.ts` and the integration tests get it alike, and closes it before shutdown. Handlers are plain functions per area (`realtime/handlers/*.handlers.ts`) bound to each socket through the wrapper.
- The server never sends per-second ticks. Clocks are `deadlineAt` + `serverNow` (see The clock).
- A single instance means Socket.IO's default in-memory adapter. When Gradify moves to 2+ instances, add `@socket.io/redis-adapter` on a paid Redis; no event changes are needed.
- Every event, payload, permission and rate limit is in `docs/SOCKET-EVENTS.md`.

---

## Auth: teachers

Only teachers have accounts (decided). Built in milestone 1 (`modules/auth`, `modules/users`).

### Tokens and cookies

- **Access token:** JWT (HS256, `ACCESS_TOKEN_TTL_SECONDS`, default 900 = 15 min), claims `{ sub: userId, typ: 'teacher', sv: sessionVersion }`. Kept **in memory only** in the web app (never localStorage). Sent as `Authorization: Bearer` on REST and in the socket handshake.
- **Refresh token:** 32 random bytes in cookie `gr_refresh` (`HttpOnly; Secure; SameSite=Lax; Path=/api/auth`; `Secure` is set whenever `APP_URL` is https, which production requires, and left off for local http, where WebKit drops Secure cookies). The DB stores only its SHA-256 hash in `refresh_tokens` (`userId`, `familyId`, `tokenHash`, `persistent`, `expiresAt`, `usedAt`, `userAgent`, `ip`). Rotated on every refresh. Reusing a token more than 10 s after its first use (`REFRESH_REUSE_GRACE_MS`) revokes the whole family (theft detection); within those 10 s it gets another new token, because two tabs or a reload can honestly send the same cookie twice. Refresh, sign-out and everything that revokes tokens lock the teacher's user row first, so a refresh running at that moment can't leave a live token behind. Lifetime: 30 days from last refresh when "Keep me signed in" is ticked (`persistent`), otherwise a session cookie with a 12 h server-side cap.
- **Signed-in hint:** cookie `gr_si=1` (`Path=/`, not HttpOnly, no secret) lets Next.js `middleware.ts` redirect signed-out visitors away from teacher routes and signed-in ones away from `/signin` without an API call. It grants nothing.
- `users.sessionVersion` increments on password change, password reset and "Sign out of all devices"; access tokens with an older `sv` are refused and all refresh tokens are deleted. Account deletion removes the user row, so its tokens stop working too. A socket's token is checked only when it connects, so after the commit each of these, and Google taking over an unverified account, also closes the teacher's open sockets (`SocketHub.disconnectTeacher`); connecting again with the old token is refused `UNAUTHENTICATED`. Closing them never fails the request.

### Passwords

Argon2id via `@node-rs/argon2` (`memoryCost 19456 KiB, timeCost 2, parallelism 1`, OWASP minimum; fits 512 MB). Minimum 10 characters, max 128, checked against the top-100k breached-password list shipped in `apps/api/src/modules/auth/data/` (no external call). The sign-up strength hint ("Good. Add a symbol to make it stronger.") is client-side only (`zxcvbn-ts`).

### Endpoints

| Endpoint | Does | Errors |
| --- | --- | --- |
| `POST /api/auth/signup` | `{ name, email, password, school?, acceptTerms: true }`. Creates an **unverified** user, sends a 6-digit code, sets refresh cookie (a session family: there is no "Keep me signed in" on sign-up), returns `{ accessToken, user }` (201). Unverified teachers can only reach `@AllowUnverified` routes: refresh, sign-out, sign-out-all, `GET /api/users/me` and the `/verify-email` endpoints; everything else answers 403 `EMAIL_NOT_VERIFIED`. | 400 `VALIDATION_ERROR`, 409 `EMAIL_TAKEN`, 429 `RATE_LIMITED` |
| `POST /api/auth/verify-email` | `{ code }` for the signed-in unverified user. Code is 6 digits, stored as an HMAC-SHA256 of `userId:code` (key derived from `JWT_SECRET` with HKDF), valid 15 min, 5 tries (counted in one `UPDATE … WHERE attempts < 5`, so parallel guesses can't pass it), then a new code is needed. Returns `{ user }` (200); the access token stays the same, since `AuthGuard` reads `emailVerifiedAt` on every request. An already verified teacher gets 200 too. | 400 `CODE_INVALID`, 400 `CODE_EXPIRED` (also when there is no code), 429 `TOO_MANY_ATTEMPTS`, 429 `RATE_LIMITED` |
| `POST /api/auth/verify-email/resend` | Replaces the code with a new one and emails it (204). 60 s cooldown after the last code, worked out from its `expiresAt` (the UI shows the countdown). Already verified: 204, nothing sent. | 429 `RATE_LIMITED` with `Retry-After` |
| `POST /api/auth/signin` | `{ email, password, keepSignedIn }`. Same error for unknown email, wrong password and Google-only accounts. Lockout: 5 failures per account per 15 min → 15 min lock (Redis). | 401 `INVALID_CREDENTIALS`, 423 `ACCOUNT_LOCKED`, 429 |
| `POST /api/auth/refresh` | Rotates the cookie, returns `{ accessToken, user }`. | 401 `UNAUTHENTICATED`, 401 `REFRESH_TOKEN_REUSED` (both clear the cookies). Any other failure keeps them and rotates nothing, so the browser can try again |
| `POST /api/auth/signout` | Deletes this refresh token's whole family, clears cookies (204). | — |
| `POST /api/auth/signout-all` | Bumps `sessionVersion`, deletes all refresh tokens and closes the teacher's open sockets (204). | — |
| `POST /api/auth/password/forgot` | `{ email }`. Always 204 (no account enumeration): after the per-email count, the account lookup and the email run in the background, so the answer is as fast for unknown emails. Sends a link `APP_URL/reset-password#token=<43-char base64url>` valid 30 min, single use, stored as SHA-256; a new link replaces any earlier unused one. Accounts without a password (Google-only) get a link too, which is how they add one. | 429 `RATE_LIMITED` (5 / hour / IP, 3 / hour / email) |
| `POST /api/auth/password/reset` | `{ token, password }`. Sets password, bumps `sessionVersion`, deletes all refresh tokens, closes the teacher's open sockets, ends a sign-in lockout and clears this browser's cookies (204); the teacher then signs in with the new password. The token is claimed in one `UPDATE … WHERE used_at IS NULL`, so one link can't be used twice. | 400 `RESET_TOKEN_INVALID` (expired, used or unknown), 400 `VALIDATION_ERROR` (breached password; the link stays usable) |
| `POST /api/auth/password/change` | Signed in and verified. `{ currentPassword, newPassword }`. Bumps `sessionVersion` and deletes all refresh tokens, then starts a new session for this browser (keeping its "Keep me signed in") and returns `{ accessToken, user }` (200): every other device is signed out. The teacher's open sockets are closed, this browser's too: it connects again with its new token. Wrong current passwords count towards the sign-in lockout. | 401 `INVALID_CREDENTIALS` (also for an account without a password), 423 `ACCOUNT_LOCKED`, 400 `VALIDATION_ERROR` |
| `GET /api/auth/google/start` | `?next=&keep=1` (strict). Redirects to Google (`scope=openid email profile`, S256 PKCE challenge, `state`, `nonce`, `prompt=select_account`). `state`, the PKCE `code_verifier`, `nonce`, `next` (through `safeNextPath`) and `keep` ("Keep me signed in", sent by `/signin` only) go in the HttpOnly cookie `gr_oauth` (`Path=/api/auth/google`, `SameSite=Lax`, 10 min). 20 / min / IP. | Not configured or bad query: redirects to `/signin?error=google` |
| `GET /api/auth/google/callback` | Clears `gr_oauth` (one use), checks `state` against it, exchanges the code with the verifier, verifies the ID token (RS256 against Google's keys, `iss`, `aud`, `exp`, `nonce`, `email_verified`). Then, in one transaction (`modules/auth/google/google.linking.ts`): the user already linked to this Google `sub` signs in, whatever their email is now; else the user with the same email is linked (if that account was never verified it becomes verified, its password is deleted, `sessionVersion` goes up, all its refresh tokens and codes are deleted and its open sockets are closed, so whoever registered the address first loses access); else a verified user without a password is created (name from Google, else the email). Deleted accounts and accounts linked to another Google account are refused. Sets the refresh cookie (persistent with `keep`), redirects to `next` or `/dashboard`. Unknown query keys from Google are dropped. | Any failure (cancelled, wrong `state`, no cookie, refused code, bad token, refused account) redirects to `/signin?error=google` and logs only the reason |
| `POST /api/auth/google/link` | Signed in and verified (Settings › **Connect**). Refused when a Google account is already linked or Google isn't configured. Sets `gr_oauth` with `linkUserId` and returns `{ url }`; the page goes there. The callback then also needs this browser's `gr_refresh` to be a live token of that teacher (read with `RefreshTokenService.ownerOf`, not rotated), because `gr_oauth` alone could be forged. It links the Google account (its email may differ from the account's), keeps the session and redirects to `/settings?tab=profile&google=linked`; `google=taken` when that Google account belongs to another teacher, `google=error` for anything else. 20 / min / IP. | 400 `VALIDATION_ERROR` (already linked, or not configured) |
| `DELETE /api/auth/google/link` | Signed in and verified (**Disconnect**). Removes the Google link and returns `UserDTO`. Refused for an account without a password, which could no longer sign in. | 400 `VALIDATION_ERROR` |
| `GET /api/users/me` | The signed-in teacher as `UserDTO` (`packages/shared/src/schemas/user.ts`), including `passwordChangedAt` and `googleEmail` (the linked Google address). Open to unverified teachers. | 401 `UNAUTHENTICATED`, 401 `TOKEN_EXPIRED` |
| `PATCH /api/users/me` | Signed in and verified. `updateUserSchema`: any of `name`, `displayTitle`, `school` (empty clears), `theme`, the three notification flags. Returns `UserDTO`. | 400 `VALIDATION_ERROR` |
| `DELETE /api/users/me` | Signed in and verified. `{ confirmEmail, password? }`: `confirmEmail` must equal the account email (case-insensitive), and `password` is required and checked (counting towards the sign-in lockout) when the account has one. In `PrismaService.purge()`: the user row is deleted first and the cascades remove everything they own (exams, versions, sessions, participants, attempts, answers, imports, sign-in data), then their audit rows lose `actorId`/`ip`/`userAgent`, then `account.deleted` is recorded. After the commit their open sockets are closed and `StorageCleanup.scheduleUserPurge` deletes every version of their files in B2 under `imports/<uid>/` and `avatars/<uid>/`, after the response, in 3 tries (then logged; not yet a durable queue). Clears this browser's cookies (204). 5 / 15 min / IP. | 400 `VALIDATION_ERROR` (email doesn’t match, password missing), 401 `INVALID_CREDENTIALS`, 423 `ACCOUNT_LOCKED`, 429 |

The Google redirect URI is `APP_URL/api/auth/google/callback`, which goes through the Vercel rewrite, so the cookie is set on the app's own domain.

### Web client (`apps/web/src/lib/auth/`)

- `session.ts` holds the access token and user in memory (module state, no zod, since it loads on every page). `refreshSession()` is single-flight: the page-load refresh, React strict mode's second effect and parallel 401 retries share one request, because sending a rotated cookie twice would look like theft (`REFRESH_TOKEN_REUSED`). Tabs share the cookie, so they take turns through the Web Locks API; browsers without it rely on the API's 10 s grace.
- `AuthProvider` sits in the root layout so the token survives the move from `/signin` to the teacher pages. On page load it refreshes once, and **only when `gr_si` is set**, so visitors and students never call the API. Status is `loading`, `signedIn`, `signedOut` or `error` (API unreachable: "We can’t reach the server" with **Try again**, never a redirect loop). Sign-in and sign-up forms (`features/auth`) call the API and store the result with `setSession()`.
- `lib/api.ts` sends the Bearer token unless `auth: false` (sign in, sign up, sign out). It refreshes and retries once only on 401 `TOKEN_EXPIRED` or `UNAUTHENTICATED`, never on other 401s such as `INVALID_CREDENTIALS`; a second token error signs out. A failed connection throws `NetworkError`. Student calls pass `token: <student access token>` instead: it is sent as the Bearer token, the teacher session is never read or refreshed, and on `TOKEN_EXPIRED` the caller refreshes it (`refreshStudentToken`). `token` together with `auth: true` is refused.
- `RequireTeacher` (the `(teacher)` layout) shows a loading state, then the page, or replaces the URL with `/signin?next=<path>` (`/signin` alone after **Sign out**). **Sign out** needs the API, which alone can remove the HttpOnly cookie: if the call fails, the teacher stays signed in and a toast says so. `middleware.ts` does the same redirects earlier from `gr_si` alone, and sends signed-in visitors from `/signin` and `/signup` to `/dashboard`. `next` always goes through `safeNextPath` (`packages/shared`).
- Unverified sign-ins go straight to `/verify-email`, ignoring `next`. `RequireTeacher` also sends signed-in teachers whose email isn't verified to `/verify-email` (a reload or a typed URL). That screen needs a signed-in teacher (`middleware.ts` and the screen itself send signed-out visitors to `/signin?next=%2Fverify-email`), sends verified teachers who arrive there to `/dashboard`, and after a correct code shows the verified state and updates the session's user (`updateUser`). **Change it** signs out and opens `/signup`. The resend countdown starts at 60 s on arrival and after each resend; a 429 restarts it from `Retry-After` (`ApiError.retryAfterSec`).
- The socket client (`lib/socket.ts`) reads the session's current token on every (re)connect, so a `TOKEN_EXPIRED` handshake refreshes (`refreshSession()`) and reconnects once; a second `TOKEN_EXPIRED` or `UNAUTHENTICATED` signs out. When the server closes a teacher's socket, the client waits 1–2 s and uses the tab's new token, or refreshes first if it still has the old one (docs/SOCKET-EVENTS.md › Connecting).

---

## Student access (no accounts)

Decided: students never sign up. They join with a 6-digit exam code (or a link that carries it) and their full name, take the exam and see only their score.

- **Lookup ("Exam found"):** `POST /api/student/lookup { code }` → `200 StudentSessionInfo`, so the name step can show the exam title, teacher, question count and minutes before a name is typed. `StudentSessionInfo` also carries `instructions` (from the version snapshot, null when there are none), which a scheduled exam shows before **Start**, and `monitoring` (the session's `settings.monitoring` level: `off | standard | strict`), so the Start screen can say the exam is monitored before it begins. It is built only by `toStudentSessionInfo` (`modules/student/student.serializer.ts`) and holds no other setting and never answers. It refuses with the same errors the join would give (below; one exception while a student may change device) and shares the join rate limit (see SECURITY.md).
- **Join:** `POST /api/student/join { code, name }` → `201` (rate limited per IP, see SECURITY.md). The code may contain spaces (`482 913`). The server finds the session with that code that hasn't ended, checks the window, the 150-student cap and the name rule, then creates a `participants` row with a random 32-byte **participant token** (stored as SHA-256). Response: `{ participant: { id, name }, session: StudentSessionInfo, accessToken }` and cookie `gr_pt_<sessionId>` (`HttpOnly; Secure; SameSite=Lax; Path=/api/student; Max-Age` = scheduled: `closesAt` + 24 h; live (no closing time): 48 h from joining). Lookup, join and token responses carry `Cache-Control: no-store`.
- **Join errors:** `CODE_NOT_FOUND` (404: no session holds the code, and none that ended in the last 24 h did; only these count as wrong codes for the anomaly alarm); `EXAM_NOT_OPEN` (409, details `{ opensAt, examTitle }`); `EXAM_CLOSED` (409: the window has ended, or the teacher ended the session in the last 24 h); `LATE_JOIN_OFF` (409: a live exam is running or paused with `allowLateJoin` off); `SESSION_FULL` (409, details `{ maxStudents }`); `NAME_TAKEN` (409). A browser whose `gr_pt_<sessionId>` cookie belongs to a participant of the session gets past `EXAM_CLOSED`, `LATE_JOIN_OFF` and `SESSION_FULL` at lookup and join (same-device resume). Lookup also answers such a browser for a session whose window has closed or that ended in the last 24 h (state `ended`), so a new tab can still reach the result; join keeps refusing it. Lookup checks the sessions this browser joined first, so if a new session has reused the code, that browser still sees the one it joined until its access ends. A participant the teacher lets continue on another device has no cookie there yet and lookup doesn't know their name, so while any participant of the session has `rejoinAllowedUntil` ahead, lookup lets everyone past `LATE_JOIN_OFF` and `SESSION_FULL`. Join decides by the name: that participant's gets in, a newcomer is refused with the same codes. A late joiner of a running live exam is let in and gets their attempt right after the join commits (Taking an exam › Start, Late join).
- **After joining:** a live session goes to the lobby (`/exam/[code]/lobby`), a scheduled one to `/exam/[code]`. `/j/[code]` fills the code in and looks it up straight away.
- **Code → session on `/exam/[code]`** (`features/exam/useStudentSession.ts`): the join stores the `StudentSessionInfo` in `sessionStorage` under `gr_si_<code>`. The page reads it, or, in a new tab or after storage was cleared, calls the lookup again and stores the answer. The token comes from `sessionStorage` (`gr_st_<sessionId>`) or a refresh with the participant cookie. Any API refusal on the way (no cookie, unknown code) shows "Join the exam again" with a link to `/j/<code>`; a live session is sent to its lobby.
- **Student access token:** JWT (HS256, 15 min), claims `{ sub: participantId, sid: sessionId, typ: 'student', ph }`, where `ph` is the first 16 hex characters of the participant token's SHA-256. `StudentGuard` checks the participant still exists in that session, that `ph` still matches its token hash (else `PARTICIPANT_REPLACED`, 403) and that the session ended less than 24 h ago. Kept in memory (and `sessionStorage` for the current tab so a refresh doesn't need the cookie round trip). Refreshed with `POST /api/student/sessions/:sessionId/token` → `200 { accessToken }`, which reads `gr_pt_<sessionId>` (missing, unknown or expired: `UNAUTHENTICATED`).
- **Same-device resume:** refresh, crash, closed tab, dropped Wi-Fi: the cookie brings the student back to the same participant and attempt. Joining again with the same name from the browser whose cookie holds that participant's token resumes it (same token, no `NAME_TAKEN`).
- **Name rule:** names are NFC-composed, trimmed, spaces collapsed, curly apostrophes stored as straight ones; 2–60 characters, Unicode letters and marks, spaces, `.'-`, with at least one letter. `nameKey` is the lower-cased, accent-stripped form. A name whose `nameKey` is already used in the session is refused with `NAME_TAKEN` ("Someone with this name has already joined. Add your surname or an initial."). This stops one student resuming another's attempt by typing their name.
- **Other-device resume:** the teacher allows it from the student's row menu (live view, step 3.3; submissions list while the session hasn't ended, step 5.3: "Let them continue on another device"), which sends `participant:allow-rejoin` (`SessionCommandsService.allowRejoin` in the live module, audited `participant.rejoin_allowed`). That sets `participants.rejoinAllowedUntil = now + 10 min`, for students of a session that hasn't ended. Joining with the same name in that window rebinds the participant to the new device (new token, old token hash replaced, so access tokens of the old device fail with `PARTICIPANT_REPLACED`). Once the rebind commits, and before the join responds, `SocketHub.replaceParticipant(id)` sends `participant:replaced` to `participant:<id>` and disconnects those sockets; the old device's handshakes are refused `PARTICIPANT_REPLACED`. The old device shows the "This tab is closed" card, in the waiting room or the exam. The window closes once it is used, and when the student joins again from the device they had; refreshing the access token doesn't close it. After it, the same name gets `NAME_TAKEN`. See SPEC.md › Open questions: this action is a small addition to the mockups.
- **What a student can read:** only their own participant, their own attempt, the sanitized questions of their version (in their order), their own answers and, after submitting, their own score. Never other students, never the answer key.

---

## Data model (Postgres via Prisma)

`apps/api/prisma/schema.prisma`. All ids are UUIDv7 (`@default(uuid(7))`, time-ordered so indexes stay compact). All timestamps are `timestamptz` in UTC. Tables and columns are snake_case in Postgres (`exam_sessions.join_code`) and camelCase in code, mapped in the schema; this file uses the camelCase names. Money and billing tables do not exist in v1.

### Tables

| Table | Key fields | Notes |
| --- | --- | --- |
| `users` | `id`, `email` (citext, unique), `emailVerifiedAt`, `passwordHash?`, `passwordChangedAt?` (set with every new password, null without one), `name`, `displayTitle?` ("Lecturer"), `school?`, `avatarKey?`, `plan` (`free`), `theme` (`light`/`dark`/`system`), `notifyResultsReady`, `notifyImportFinished`, `notifyUsage80` (bools), `sessionVersion` (int), `lastLoginAt`, `createdAt`, `deletedAt?` | Teachers only. `passwordHash` never leaves the server (Prisma `omit` default). |
| `oauth_accounts` | `id`, `userId`, `provider` (`google`), `providerUserId` (unique with provider), `email` | Google link. |
| `refresh_tokens` | `id`, `userId`, `familyId`, `tokenHash` (unique), `persistent`, `expiresAt`, `usedAt?`, `ip`, `userAgent`, `createdAt` | Expired rows are deleted by the cleanup (see Background work). |
| `email_codes` | `id`, `userId`, `purpose` (`verify_email`), `codeHash`, `attempts`, `expiresAt`, `usedAt?` | One active per user and purpose. |
| `password_resets` | `id`, `userId`, `tokenHash` (unique), `expiresAt`, `usedAt?` | 30 min. |
| `exams` | `id`, `ownerId`, `title`, `course?`, `instructions?`, `timeLimitSec`, `status` (`draft`/`published`/`archived`), `draftRevision` (int, bumps on every edit), `lastPublishedRevision?`, `currentVersionId?`, `defaultSettings` (JSONB: the builder's Delivery settings and the last-used session settings), `createdAt`, `updatedAt` | The editable draft. How the builder saves: see Builder saves. |
| `questions` | `id`, `examId`, `position` (int), `type` (`mcq`/`true_false`/`fill_blank`), `stem` (text, plain + limited markdown), `options` (JSONB `[{ id: 'o1', text }]`, MCQ 2–6, TF fixed `[true,false]`), `correct?` (JSONB, null until the teacher chooses the answer: MCQ `{ optionId }`, TF `{ value: boolean }`, blank `{ accepted: string[] }`), `matchRules` (JSONB `{ caseSensitive=false, ignoreAccents=true, ignorePunctuation=false }`), `points` (int 1–100), `explanation?`, `source` (`manual`/`import`), `importConfidence?` (0–1), `importDraftId?`, `createdAt`, `updatedAt` | Unique `(examId, position)` deferrable. Option ids are stable strings, so shuffling never changes what an answer means. |
| `exam_versions` | `id`, `examId`, `versionNo` (unique with examId), `snapshot` (JSONB: title, instructions, timeLimitSec, ordered questions with options, correct, matchRules, points), `totalPoints`, `questionCount`, `contentHash` (SHA-256 of canonical snapshot), `publishedAt`, `publishedBy` | **Immutable.** No `UPDATE` path exists in code; a DB trigger rejects every update, and deletes outside a purge (below). |
| `exam_sessions` | `id`, `examId`, `versionId`, `ownerId`, `mode` (`live`/`scheduled`), `joinCode` (6 digits), `state` (see state machine), `opensAt?`, `closesAt?` (scheduled), `timeLimitSec`, `startedAt?`, `endsAt?` (live, server deadline for everyone), `pausedAt?`, `pausedTotalSec`, `endedAt?`, `endedReason?` (`teacher`/`time`/`window_closed`), `settings` (JSONB, below), `maxStudents` (150 on free), `createdAt` | Partial unique index on `joinCode` where `state <> 'ended'`. Index `(ownerId, state)`, `(state, closesAt)`. |
| `participants` | `id`, `sessionId`, `name`, `nameKey` (normalized for the uniqueness rule), `tokenHash` (unique), `rejoinAllowedUntil?`, `joinedAt`, `lastSeenAt`, `ipHash` (HMAC, for abuse only), `userAgentShort` | Unique `(sessionId, nameKey)`. |
| `attempts` | `id`, `participantId` (unique: one attempt per participant in v1), `sessionId`, `versionId`, `questionOrder` (JSONB `string[]` of question ids), `optionOrders` (JSONB `{ [questionId]: string[] }`), `status` (`not_started`/`in_progress`/`submitted`/`voided`), `startedAt?`, `deadlineAt?`, `submittedAt?`, `submitReason?` (`student`/`time_up`/`teacher_ended`/`window_closed`/`violations`), `submitKey?` (unique), `score?` (numeric 7,2: 200 questions × 100 points fit), `maxScore` (same), `pausedMs` (default 0: how long the session was paused after this attempt started, added up by each resume), `durationSec?` (without the pauses; see Submit), `violationCount` | `deadlineAt` is set only by the server. Index `(status, deadlineAt)` for the sweeper, `(sessionId, status)`. |
| `answers` | `attemptId`, `questionId` (PK together), `response` (JSONB: `{ optionId }`, `{ value }`, `{ text }` max 500 chars), `clientSeq` (int), `savedAt`, `timeSpentMs` (int, accumulated), `isCorrect?`, `pointsAwarded?` | Upsert with `WHERE answers.clientSeq < EXCLUDED.clientSeq`, so stale or repeated saves never overwrite newer ones. |
| `integrity_events` | `id`, `attemptId`, `type` (`tab_hidden`/`window_blur`/`fullscreen_exit`/`fullscreen_unsupported`/`copy_blocked`/`paste_blocked`/`context_menu_blocked`/`multiple_devices`/`reconnected`), `at`, `durationMs?`, `details` (JSONB, small) | Append-only, except that `durationMs` is filled in when the student is back. `at` is the server's time. `details` is `{ clientAt }` (the browser's time) for a reported event and `{ difference: 'user_agent' \| 'ip_address', pairHash }` for `multiple_devices`. At most 500 rows per attempt (`MAX_INTEGRITY_EVENTS_PER_ATTEMPT`). `reconnected` isn't written yet. Index `(attemptId, at)`. |
| `import_jobs` | `id`, `ownerId`, `examId`, `fileKey`, `fileName`, `fileHash`, `fileSize`, `mime`, `status` (`uploaded`/`queued`/`processing`/`review`/`done`/`failed`), `stage` (`reading`/`ocr`/`finding_questions`/`matching_key`), `progress` (0–100), `pageCount?`, `pageSizes?` (JSONB `[[width, height], …]` in PDF points; null for DOCX and until known), `ocrPages`, `scannedPages` (int[]), `skippedPages` (int[]), `error?` (an error code), `attempts` (int), `retriedAt?`, `startedAt?`, `finishedAt?`, `createdAt` | Also the job queue (see Background work). |
| `import_drafts` | `id`, `jobId`, `position`, `page`, `bbox?` (JSONB, for highlighting on the original page), `rawText`, `proposedType`, `stem`, `options` (JSONB), `proposedCorrect?` (JSONB, only from an answer key in the file), `points` (int, default 1), `explanation?`, `matchRules?` (JSONB, null = defaults), `confidence` (0–1), `flags` (text[]: `ocr`, `low_confidence`, `no_answer`, `ambiguous_type`, `duplicate`, `duplicate_options`, `too_long`), `status` (`pending`/`approved`/`removed`), `edited` (bool, the teacher changed it), `questionId?`, `updatedAt` | `proposedType`, `options` and `proposedCorrect` hold the teacher's edits once there are any. Becomes a `questions` row only when the teacher approves it and adds it to the exam. |
| `usage_counters` | `userId`, `period` (`YYYY-MM`), `examsPublished`, `attempts`, `ocrPages`, `storageBytes` | PK `(userId, period)`. Incremented in the same transaction as the action. |
| `session_stats` | `sessionId` (PK), `computedAt`, `data` (JSONB: watermark, summary, distribution, per-question stats) | Cache of analytics (aggregates only), rebuilt after each submit (coalesced per session) and on read when missing or stale. See Results, analytics and exports. |
| `audit_logs` | `id`, `actorType` (`teacher`/`student`/`system`), `actorId?`, `action`, `targetType`, `targetId`, `ip?`, `userAgent?`, `at`, `metadata` (JSONB) | Append-only (trigger rejects UPDATE/DELETE outside a purge, below). No foreign keys: the record outlives what it describes. |

### Session `settings` JSONB (validated by `sessionSettingsSchema`)

```ts
{
  shuffleQuestions: boolean,        // default true
  shuffleOptions: boolean,          // default true (MCQ only; TF keeps True/False order)
  autoSubmitAtZero: true,           // always on in v1 (decided)
  oneMinuteSound: true,             // always on; students can mute locally
  monitoring: 'off' | 'standard' | 'strict',   // default 'standard'
  strictAutoSubmitAfter: number | null,        // violations before auto-submit; null = never (strict only)
  showScoreAfterSubmit: true,       // always on in v1 (decided: score only, no answers)
  allowLateJoin: boolean,           // live: may students join after Start? default true
  graceSec: number                  // network grace after deadline for in-flight saves, default 5, max 30
}
```

### Constraints that protect grades

- Unique `(attemptId, questionId)` on `answers`; unique `submitKey` on `attempts`; one attempt per participant.
- Foreign keys everywhere with `ON DELETE CASCADE` from `users` down, so deleting a teacher deletes their data. Two exceptions: `answers.questionId` points into the version snapshot (the draft question may be gone), and `audit_logs` has none.
- `exam_versions` and `audit_logs` are append-only by trigger (migration `0002_append_only`): `UPDATE`, `DELETE` and `TRUNCATE` fail.
- **Purge:** account and exam deletion, the 12-month clean-ups and the audit anonymiser must run inside `PrismaService.purge()`, a transaction that sets `app.purge`. It allows deletes in both tables, and setting `actorId`, `ip` and `userAgent` to null in `audit_logs`. Published versions can't be updated even there. The triggers stop mistakes and bugs, not someone who can run any SQL.
- Check constraints: `points BETWEEN 1 AND 100`, `timeLimitSec BETWEEN 60 AND 28800`, `maxStudents BETWEEN 1 AND 1000`, `joinCode` is 6 digits.

### Migrations and seed

- `prisma migrate deploy` applies migrations, using `DIRECT_DATABASE_URL` (Neon's non-pooled host). Locally that is `pnpm db:migrate`. For Neon it is run from the operator's computer **before** the code that needs it is pushed (README, Deploy checklist), not when the container starts (decided 2026-12-15): cold starts stay short and leave Neon asleep, and a failed migration can't keep the API down. Render's free plan has no pre-deploy command. Runtime uses the pooled host (`DATABASE_URL`) through the `pg` driver adapter, with at most 5 connections (set in `PrismaService`).
- **New migration:** change `schema.prisma`, run `pnpm --filter @gradify/api exec prisma migrate dev --create-only --name <name>`, read the SQL, then `pnpm db:migrate`. What Prisma can't express (checks, the partial and deferrable unique constraints, triggers) is written by hand in the migration. An integration test fails if the schema and the migrations differ.
- The client is generated into `apps/api/src/generated/prisma` (not committed) by `db:migrate` and before `dev`, `build`, `typecheck` and the tests. Prisma is pinned to 7.x: npm's `latest` tag for the `prisma` CLI is a release candidate of 8.
- `pnpm db:seed` creates the mockups' demo data: Dr. A. Ndiaye (`a.ndiaye@example.com`), the CS 201 / MATH 152 / ECON 101 / CHEM 210 exams, a closed session with 38 students and flags, so every screen can be checked against the canvas. Running it again replaces that teacher's data only. Times are relative to the day it runs.
- `pnpm db:reset` empties the local database, applies every migration and seeds it. Both commands refuse production and any host other than this machine.

---

## Exams, questions and versions (`modules/exams`, `modules/questions`)

All routes need a signed-in, verified teacher. Malformed ids answer 400, unknown ids and other teachers' ids 404.

| Route | Does |
| --- | --- |
| `POST /api/exams` | `createExamSchema` → 201 `ExamDTO`, a draft. |
| `GET /api/exams?status=` | The teacher's `ExamDTO[]`, last edited first. `status` is a tab of My exams (`draft`, `scheduled`, `live`, `closed`); without it, all exams. No paging: the page filters by text itself. |
| `GET /api/exams/:id` | `ExamDetailDTO`: `ExamDTO` plus the instructions, `delivery` and the questions in order, with their answers. |
| `PATCH /api/exams/:id` | `updateExamSchema`, any of title, course, instructions, time limit → `ExamDTO`. |
| `PATCH /api/exams/:id/delivery` | `deliverySchema`: mode, shuffle questions, shuffle options, late joining, monitoring level, `strictAutoSubmitAfter` → 204. The builder shows the first four and sends the rest back unchanged. Merged into `defaultSettings`; doesn't bump `draftRevision`, because the exam itself hasn't changed and publishing would otherwise write a needless version. |
| `DELETE /api/exams/:id` | 204. Deletes the exam with its versions, sessions, results and imports, in `PrismaService.purge()`. The same transaction takes its import jobs' `fileSize` off `storageBytes`; after the commit `StorageCleanup.scheduleImportPurge` deletes every version under each job's `imports/<userId>/<jobId>/` (3 tries, then logged). While a session is active (lobby, running, paused or an open window): 409 `EXAM_IN_USE`. |
| `POST /api/exams/:id/duplicate` | Optional body `duplicateExamSchema`: what the copy changes → 201 `ExamDTO`, see Duplicate below. |
| `POST /api/exams/:id/questions` | `draftQuestionSchema` → 201 `QuestionDTO`, added at the end. |
| `PATCH /api/exams/:id/questions/:questionId` | The **whole** question (`draftQuestionSchema`): what is left out goes back to its default. Id, place and `source` stay. |
| `DELETE /api/exams/:id/questions/:questionId` | 204. |
| `PATCH /api/exams/:id/questions/order` | `{ questionIds }`, exactly the exam's questions in their new order → 204. Otherwise 400: another tab changed them. |
| `POST /api/exams/:id/questions/:questionId/duplicate` | 201 `QuestionDTO`, a copy right after the original. |

- **Every edit** of an exam or its questions starts with `ExamsService.touchDraft` in its transaction. One `UPDATE … WHERE id AND ownerId` checks the owner, bumps `exams.draftRevision` and `updatedAt`, and locks the exam, so parallel edits can't pass the question limit or take the same position. A failed edit bumps nothing.
- **Limit:** adding or duplicating a question past 200 answers 403 `LIMIT_REACHED` with `details: { limit: 'questionsPerExam' }`.
- **Positions** only give the order: deleting leaves a gap, and the API never returns them.
- **Status** (`modules/exams/examStatus.ts`) is worked out from the sessions with `effectiveState`, never stored: **live** while students can be in a session (lobby, running, paused or an open scheduled window), else **scheduled**, else **closed**; **draft** when never published. `ExamDTO.session` is the session it comes from, with its join code: the newest live one, else the next window to open, else the newest ended one.
- **Builder saves** (`apps/web/src/features/builder/`): the builder loads the exam once, then what is on screen is the truth; it never refetches by itself, so typing is never overwritten.
  - A change saves 800 ms after the last one, as a whole question, the whole order or the whole `delivery`. One request at a time, always with the latest content, so an older save can't land last.
  - Add, duplicate, delete and Settings first save what is pending, then run.
  - **Preview** and **Publish** load the exam from the API, so the builder opens them once every edit is saved. If that fails, the teacher stays in the builder.
  - Hiding the tab, leaving the page, and the connection coming back save at once. On `pagehide` (close or refresh) every pending change is sent in parallel with `keepalive`.
  - Points that aren't 1–100 stay on screen and are flagged; the question saves with its last valid points.
  - A failed save shows "Draft · not saved" with **Try again** and is retried on the next edit, never on a timer. Only then does the browser warn before leaving.
  - A question that is gone (404) or a refused order (400) means another tab changed the exam: a toast, then the exam reloads.
- **Validation** (`packages/shared/src/exam/validateExam.ts`, pure, used by the builder's Publish checklist and by the API at publish):
  - every question has a stem; MCQ has 2–6 non-empty options with no two identical, exactly one correct option; TF has a value; fill-blank has 1–10 accepted answers, each 1–100 chars and not empty once normalized; points 1–100;
  - two options are identical when they are equal after trimming and collapsing spaces. Case, accents, punctuation and superscripts count as differences (`String` / `string` is a fair question);
  - the exam has 1–200 questions, a title, a time limit;
  - returns `{ ok, issues: [{ questionId?, code, message }] }`. Messages match the mockups ("Choose the correct answer.", "Add at least one accepted answer.", "Question 14 has two identical options"). The UI counts by `code` for lines like "2 questions need an answer key".
- **Text limits** (`constants.ts`, enforced by `schemas/exam.ts` and `schemas/question.ts`): title 150, course 100, instructions 2,000, stem 2,000, option 500, explanation 2,000 characters. NUL characters are refused, because Postgres can't store them.
- **Two question schemas:** `draftQuestionSchema` accepts unfinished questions, so drafts can autosave; `publishedQuestionSchema` (inside `examSnapshotSchema`) needs everything grading relies on.
- **Duplicate an exam:** `POST /api/exams/:id/duplicate` copies the draft, its questions and `defaultSettings` (not versions, sessions or results) into a new draft titled "<title> (copy)", shortened to fit the title limit (`copyTitle` in `packages/shared`). Title, course, instructions and time limit sent in the body replace the copied ones, in the same transaction.
- **Versions:** publishing writes an `exam_versions` row only if `draftRevision !== lastPublishedRevision`; otherwise the new session reuses `currentVersionId`. Versions are never edited. Sessions that already started stay on their version.

## Dashboard (`modules/dashboard`)

`GET /api/dashboard/stats` → `DashboardStatsDTO`, the four stat cards. The exams table uses `GET /api/exams`.

| Field | Means |
| --- | --- |
| `publishedExams`, `publishedThisWeek` | The teacher's exams that are not drafts, and those whose first version was published in the last 7 days. |
| `activeStudents`, `liveSessions` | Sessions that are live now (as in Status above) and the students who joined them. |
| `attemptsThisMonth` | `usage_counters.attempts` of the current UTC month. |
| `averageScore`, `averageScoreChange` | Mean percentage of the attempts submitted in the last 30 days, and the points' difference with the 30 days before. Null without attempts. |

## Publishing and sessions (`modules/sessions`)

The mockups' **Settings and publish** screen is one action: choose mode and settings, then **Publish exam**.

`POST /api/exams/:id/publish` → 201, 30 per hour per teacher. Body (`publishExamSchema`):

- `mode: 'live'`, or `mode: 'scheduled'` with `opensAt` and `closesAt` (UTC). `closesAt` must be after `opensAt` and not in the past; `opensAt` may be in the past, and the session is then open at once.
- `timeLimitSec`, for this session only. The exam keeps its own, so changing it here creates no new version.
- `settings`: only what the teacher chooses (`shuffleQuestions`, `shuffleOptions`, `allowLateJoin`, `monitoring`, `strictAutoSubmitAfter`). The API adds what is always on (`autoSubmitAtZero`, `oneMinuteSound`, `showScoreAfterSubmit`) and `graceSec`, and drops `strictAutoSubmitAfter` unless monitoring is Strict. The choices and the mode also become the exam's `defaultSettings`.

In one transaction:

1. Lock the exam (`SELECT … FOR UPDATE`, filtered by `ownerId`), so edits and other publishes of it wait; run `validateExam`; refuse with `422 EXAM_INVALID { issues }` if not ok.
2. Check limits: published exams this month < 20 (`LIMIT_REACHED: exams_published`). From phase 6.
3. Create or reuse the version (above). Increment `usage_counters.examsPublished` only when a new version is created.
4. Create an `exam_sessions` row with a fresh join code (below), `state = 'lobby'` (live) or `'scheduled'`.
5. Audit `exam.published`, `session.created`.
6. Respond `{ session, joinUrl: APP_URL/j/<code>, qrSvg }` (`publishResultSchema`). The QR code is drawn after the commit. The success state shows code, link (Copy) and QR.

Publishing an exam that already has an upcoming or live session is allowed: it creates a separate session with its own code, and the other one doesn't change.

After the commit, publishing sends `sessions:changed { sessionId }` to the teacher's room (Sessions list, below).

`POST /api/sessions/:id/duplicate` ("Run again", owner only, `Cache-Control: no-store`) → 201 `PublishResult`, like publishing. It shares publishing's limit (`rateLimitKey('publish', ownerId)`, 30 per hour per teacher), counted before the ownership check. In one transaction it reads the source session with its exam (another teacher's session, or one whose exam is gone: 404 `NOT_FOUND`), then creates a new live session in the `lobby` on the exam's `currentVersionId`, copying `settings`, `timeLimitSec` and `maxStudents`, with a fresh join code, and audits `session.created` with `metadata.duplicatedFrom` (the source id). It writes no version and doesn't touch `defaultSettings`. Refusals, both 409 `INVALID_TRANSITION`: a scheduled source ("Pick a new window to run a scheduled exam again.": the old window is usually over, so the web app links to the publish page instead), or an exam with no published version ("Publish this exam again to run it."). A source in any state can be run again; the web app offers it on ended sessions only. After the commit it sends `sessions:changed`. `createSession`, `createJoinCode` and the join URL and QR code live in `modules/sessions/sessionFactory.ts`, shared by publish and duplicate. Decided in step 3.4.

### Sessions list

`GET /api/sessions` (owner only, `Cache-Control: no-store`) → `{ sessions: SessionListItem[], serverNow }` (`sessionListSchema`), for the Sessions page and the dashboard's LIVE NOW banners. Every session of the teacher that isn't ended (stored state), newest `createdAt` first, then the 50 latest ended ones (`SESSION_LIST_PAST_LIMIT`) by `endedAt` descending; there is no paging (left for later). Each item (`sessions.list.serializer.ts`): `id`, `examId`, `examTitle`, `course`, `mode`, `state` (effective, from `stateAt`, so a window that opened or closed since the last write reads right), `joinCode` (`null` once ended: the code is released), `opensAt`, `closesAt`, `startedAt`, `endsAt`, `pausedAt`, `endedAt`, `maxStudents`, `joinedCount` (participants) and `submittedCount` (submitted attempts), `createdAt`. The web app sorts them into tabs with `sessionTabOf` (`packages/shared/src/session/tabs.ts`): Live now = lobby, running, paused or open; Upcoming = scheduled; Past = ended.

The page stays current without polling: every change sends `sessions:changed { sessionId }` to `teacher:<userId>` after its commit (publish, duplicate, `session:start`/`pause`/`resume`/`end`, the live end timer and the scheduled window close, all through `SessionCommandsService.broadcast`), and the client refetches. For window boundaries that no write marks (a scheduled window opening, and closing before the scheduler's UPDATE lands), the client sets one timeout at the next `opensAt`, `closesAt` or `endsAt` still ahead (`nextBoundary`), set again after every fetch. Decided in step 3.4.

### Session state machine

```
live:       lobby ──start──▶ running ──pause──▶ paused ──resume──▶ running
              │                 │                                    │
              └──end────────────┴──────── end (teacher) / endsAt reached ──▶ ended

scheduled:  scheduled ──(now ≥ opensAt)──▶ open ──(now ≥ closesAt or teacher ends)──▶ ended
```

- `scheduled → open` is **derived from time**, not a job: `effectiveState(session, now)` (pure, `packages/shared/src/session/state.ts`) is used by every read. No write marks the opening: the stored `state` stays `scheduled` until the session ends, and `open` is never stored. The end is stored, by the window close or the teacher (The clock › Window close).
- `ended` is final. The join code is released (the partial unique index stops covering it).
- Every transition is a single `UPDATE … WHERE id = $1 AND state = $expected`, so double clicks and races can't apply a transition twice.

### Join codes and links

- 6 digits, displayed `482 913`, generated with `crypto.randomInt(0, 1_000_000)`, zero-padded, unique among non-ended sessions (inserted with `ON CONFLICT DO NOTHING`, because an error would end the transaction; max 10 tries). Codes `000000`, `123456` and repeated digits are skipped.
- Links: `APP_URL/j/<code>` (prefills the join page). QR encodes that link (`qrcode` package server-side → SVG string; `qrcode.react` on the client for the projector).
- Brute-force protection on `/api/student/join` and the code lookup: SECURITY.md › Guest access.

---

## Taking an exam (`modules/attempts`, `modules/student`)

### Start

- **Live:** students wait in the lobby (`/exam/[code]/lobby`). When the teacher presses **Start exam** (`session:start`, `SessionCommandsService.start`, under the session's lock), the server checks that someone is connected (otherwise `NO_STUDENTS` when nobody has joined, `NO_STUDENTS_CONNECTED` when all who joined have gone), then in one transaction moves the session `lobby → running` with a conditional UPDATE (`startedAt = now`, `endsAt = now + timeLimitSec`, `liveDeadline`) and creates attempts for every participant still present (`Presence.isConnected`) in one batch insert (`AttemptsService.createAttempts`: `createManyAndReturn` with `skipDuplicates`, `startedAt = now`, `deadlineAt = endsAt`, one usage-counter bump for all of them), plus the audit entry `session.started`. After the commit it arms each attempt's timer and the session's end timer, queues the roster rows and broadcasts `session:started { endsAt, serverNow }` to both rooms; each student's lobby moves to `/exam/[code]` at a random moment within 1 s (`START_SPREAD_MS`), so a class doesn't load at once; the exam page, not the lobby, loads the attempt. A second start finds the session no longer in `lobby` and acks `INVALID_TRANSITION`, creating nothing.
- **Late join** (`AttemptsService.ensureLiveAttempt`, under the session's lock): a participant of a live session that is running (before `endsAt`) or paused, with no attempt, gets one with `deadlineAt = endsAt` (less time). It runs in `join()` right after the bind transaction commits, for everyone the join let in (newcomers when `allowLateJoin` is on, and participants who joined before Start), and also lazily on `GET /api/student/attempt` for an existing participant. That second path covers lobby students who were offline at Start: their lobby asks for the attempt on opening, on every reconnect and on `session:ended` (Web client, Exam feature). A failure in `join()` is logged and doesn't undo the join; the next attempt read tries again. A late attempt created while paused gets no timer until resume arms it.
- **Scheduled:** after the name step the student reads the instructions and presses **Start**. `POST /api/student/attempt/start` (student token, `Cache-Control: no-store`) creates the attempt with `startedAt = now`, `deadlineAt = min(now + timeLimitSec, closesAt)` (`scheduledDeadline`). If the window is closed: `EXAM_CLOSED`; not yet open: `EXAM_NOT_OPEN` with details `{ opensAt }` (ISO string). The transaction that creates the attempt first reads the session row again `FOR SHARE` and answers `EXAM_CLOSED` if it has ended, so a Start racing the teacher's End either commits first (End's second pass submits it) or creates nothing (step 3.5). It serves scheduled sessions only: a live session answers `INVALID_TRANSITION`. It is idempotent: a second start from the same participant (a refresh, a second tab, two starts at once) creates nothing and returns the existing attempt with its deadline unchanged. The attempt id is a UUIDv7 made before the insert (`lib/ids.ts` `uuidv7`), because it is the shuffle seed (Randomization).
- Starting counts one attempt toward the teacher's monthly 1,000 (`usage_counters.attempts`). At 100% new **starts** are refused (`LIMIT_REACHED: attempts`) with a student-facing message, but attempts already running are never interrupted.

### Randomization

`buildAttemptOrder(version, settings, seed)` (pure, `packages/shared/src/exam/shuffle.ts`): Fisher–Yates with a seeded PRNG (`seed = attemptId`), so the order is reproducible in tests. Question order shuffles when `shuffleQuestions`; option order shuffles per MCQ when `shuffleOptions`. Stored on the attempt (`questionOrder`, `optionOrders`) at creation, never recomputed: a refresh, another device or a later change to the session's settings shows the same order.

Every attempt is created by `AttemptsService.createAttempts` (scheduled start, live Start, late join), so all three shuffle the same way. Answers are saved and graded by question id and option id, never by position, so shuffling can't change a score; the A, B, C letters are display only.

### What the student receives

`GET /api/student/attempt` → `{ attempt: { id, status, startedAt, deadlineAt, questionCount }, session: { state, pausedAt }, questions: StudentQuestion[], answers: { [questionId]: { response, clientSeq } }, flags: string[], serverNow, monitoring, instructions }` (`studentAttemptSchema`, strict at every level). `POST /api/student/attempt/start` returns the same shape: `201` when it created the attempt, `200` when it already existed. Only this participant's attempt is read. When they have none, the read answers `409 EXAM_CLOSED` once the session has ended and `404 NOT_FOUND` before. Both carry `Cache-Control: no-store`.

- `startedAt`, `deadlineAt`, `serverNow` and `session.pausedAt` are epoch milliseconds, like every socket time.
- `session` is the session's state at `serverNow` and its `pausedAt` (null while the clock runs), so a reload or the lobby's resync knows a live exam is paused and shows the overlay at once.
- `flags` is always `[]`: "flag for review" lives on the client (Autosave below).
- `monitoring` is the session's `settings.monitoring` level, so the student is told what's monitored.
- `instructions` comes from the version snapshot (null when there are none).
- Built only by `toStudentAttempt` (`modules/student/student.serializer.ts`), which reads the snapshot and settings itself and lets nothing else of them out.

`StudentQuestion = { id, number, type, stem, points, options?: [{ id, text }] }` in the attempt's order. Built by `toStudentQuestion()` (`packages/shared/src/exam/studentQuestion.ts`), which copies only those fields. It is shared because the teacher's preview uses it too. **No `correct`, `matchRules`, `explanation` or `source`.** A unit test pins its output and fails if a new field appears.

### Autosave

- Client: each change updates local state immediately, debounced 400 ms (`AUTOSAVE_DEBOUNCE_MS`), then emits `answer:save { attemptId, questionId, response, clientSeq, timeSpentMs }` over the socket with an ack. `clientSeq` is a per-attempt counter kept in `sessionStorage` (`gr_cs_<attemptId>`), seeded from the highest `clientSeq` the server returned, so it never goes backwards after a refresh. The counter is per tab, so every ack also raises it to the stored row's `clientSeq`; a `stale` ack with a higher stored `clientSeq` (another tab saved later) makes this tab re-send its change with a higher number, so the latest edit in the tab that made it wins.
- Server (`attempts.service.saveAnswer`): checks, in this order, the attempt belongs to the socket's participant (else `NOT_FOUND`), `status = in_progress` (else `ATTEMPT_SUBMITTED`), the session isn't paused (`SESSION_PAUSED`), `now <= deadlineAt + graceSec` (else `DEADLINE_PASSED`), question is in the version (`QUESTION_NOT_IN_EXAM`), response fits the type and the question's options (`RESPONSE_INVALID`, `attempts/responseFit.ts`); then the conditional upsert, which also requires the attempt to still be `in_progress`. `time_spent_ms` accumulates across saves. An empty blank is stored as `{ text: '' }` (it clears the answer). The ack is always the full `{ savedAt, clientSeq, stale }`: a stale `clientSeq` is not an error but `stale: true` with the stored row's `savedAt` and `clientSeq`. If the attempt was finalized between the checks and the upsert, the answer is `ATTEMPT_SUBMITTED`, not `stale`.
- **Pending answers** (`features/exam/useAnswer.ts`): every answer is kept on the device until its ack, the latest response per question, in two places: `sessionStorage` (`gr_pa_<attemptId>`), written at once so a refresh right after a tap keeps it, and the IndexedDB queue below, so a closed tab or browser does too. When the exam loads, the server's answers are merged with both copies and the highest `clientSeq` wins.
  - **Sending:** nothing is sent on a connection before its `attempt:watch` is answered. Then the waiting answers are replayed in `clientSeq` order, 10 a second. All the tab's saves together stay under 10 a second and 20 per 5 s, so the server never refuses one for its rate limit (SOCKET-EVENTS, Rate limits). A lost ack (8 s) on a live socket sends the answer, or the `attempt:watch`, again after 2 s.
  - **Refusals:** `DEADLINE_PASSED` and `ATTEMPT_SUBMITTED` show an error toast and lock input. `SESSION_PAUSED` (a save that raced `session:paused`) pauses instead: input is blocked under the overlay, the pending answers are kept, and on `session:resumed` (or an `attempt:watch` ack with `pausedAt: null`) they are replayed and input unlocks.
  - **Header:** Saved / Saving… / "Offline · answers saved on this device". Offline shows whenever the connection drops, even with nothing waiting, and after a lost ack; not before the first connection (unless answers wait) and not during a server restart (Web client, Socket client).
- **Offline queue** (step 3.7, `features/exam/offlineQueue.ts`, `idb-keyval`): IndexedDB database `exam-answers`, one entry per `<attemptId>:<questionId>` with the latest `{ response, clientSeq, savedAt }`. An ack removes the entry only if it is still the one that was sent, so one tab can't delete another tab's newer edit. `useAttempt` reads the queue when the exam loads and deletes entries older than 7 days. The attempt's entries are cleared when it is finalized, or on the way to the result page. A tab closed by `participant:replaced` removes only the entries it holds itself, because in Strict the tab that carries on can share this browser's queue (step 6.1). When IndexedDB is blocked or takes over 1 s, the exam goes on with memory and `sessionStorage`. Target: p95 server ack < 1 s.
- Flags ("flag for review") are local UI state stored in `sessionStorage` (`gr_fl_<attemptId>`). They are never sent: they don't affect grading, so submit carries only the key.

### Submit

- **Student submit:** the review dialog lists unanswered and flagged questions (each one opens its question). Confirm → the page locks and the client first waits until every waiting answer is saved (`useAnswer` `flush`), however long the connection takes, so an early submit never leaves answers behind; from the deadline on it waits at most 3 s more (`FLUSH_TIMEOUT_MS`). Then `POST /api/student/attempt/submit { submitKey }` (`submitAttemptBodySchema`, strict: the key only; REST, so it works even if the socket is struggling). `submitKey` is a UUID created once per attempt and stored in `sessionStorage` (`gr_sk_<attemptId>`), so retries, reloads and double clicks send the same key. A request that never reached the server is sent again with the same key after 1, 2 and 4 s, then every 10 s, and at once when the connection is back (`features/exam/useSubmit.ts`); meanwhile the ribbon stays on "Submitting your answers…". Any other failure shows the error with **Try again** in the ribbon, except `SESSION_PAUSED`: the submit is called off and the paused overlay shows. A submit that only the timer asked for confirms the clock first (The clock › At zero).
- **Server** (`attempts.service.finalize(attemptId, reason, { submitKey?, actor? })`): under `keyedLock` `attempt:<id>` (parallel calls queue in memory instead of holding database connections), then one transaction:
  1. `SELECT … FROM attempts WHERE id = $1 FOR UPDATE`.
  2. Already `submitted`: return the stored result (idempotent; a different `submitKey` on a submitted attempt still returns the result, never an error). Nothing is written or sent. Otherwise a student's submit while the session is paused is refused with `409 SESSION_PAUSED`; the teacher can still end a paused exam.
  3. Grade against the attempt's own frozen version (below), write `answers.isCorrect/pointsAwarded`, then `attempts.score/status='submitted'/submittedAt/submitReason/durationSec/submitKey`.
     - **The server picks the reason:** a student submit is `student` before `deadlineAt` and `time_up` from then on. The client never sends a reason.
     - `submittedAt = now`; `durationSec = max(0, round((min(now, pausedAt, deadlineAt) − startedAt − pausedMs) / 1000))`, where `pausedAt` counts only while the session is paused: the time the student had the exam open to answer, without the pauses.
  4. Audit `attempt.submitted` (target `attempt`, metadata `sessionId`, `reason`, `score`, `maxScore`); actor `student` for a student submit, `system` otherwise.
  5. After commit, and only when this call changed the attempt: clear its timer (`attemptClosed`) and emit `attempt:submitted` to every socket of the participant (`SocketHub.toParticipant`). It also queues the participant's row for the batched `roster:update` to the teacher (Live classroom), as an answer save that changed something does.
- Response `AttemptResult = { attemptId, reason, score, maxScore, percent }` (`attemptResultSchema`, strict; built only by `toAttemptResult` in `modules/student/student.serializer.ts`). The result screen shows only that (decided).
- **`GET /api/student/attempt/result`** (student token, `no-store`, 30 / min / participant): the same `AttemptResult`, for the done page after a reload or in another tab. An attempt past its deadline is finalized first (lazy enforcement); one still running answers `409 ATTEMPT_IN_PROGRESS`; no attempt, `404`.
- Both routes are counted per participant after `StudentGuard` (`refuseIfOver`, as join does), and read only the caller's own attempt.
- **Auto-submit** uses the same `finalize` with `reason = time_up | teacher_ended | window_closed | violations`. Timers, the sweeper and lazy enforcement call `finalizeIfOverdue`, which submits with `time_up` only when `deadlineAt + graceSec` has passed and the session isn't paused, and otherwise re-arms the timer.
- **Web:** the result is cached in `sessionStorage` (`gr_rs_<sessionId>`) from the submit response or `attempt:submitted`, then `/exam/[code]/done` shows it (else asks `GET …/result`; a `409` goes back to the exam). Opening `/exam/[code]` for a submitted attempt goes to `/done`. Answers still waiting on the way to the result (refused after the deadline, or the attempt was finalized without them) set `gr_dr_<attemptId>`, and the done page then shows the dropped-answers line.

---

## The clock: the server owns time (`modules/clock`, `realtime/deadlineScheduler.ts`)

- **Source of truth:** `attempts.deadlineAt` (both modes) and, in live mode, `exam_sessions.endsAt`. Clients never count down on their own authority.
- **Client display** (`apps/web/src/features/exam/useServerClock.ts`): every payload with time carries `serverNow` (epoch ms). The hook keeps `offset = serverNow − Date.now()` (median of the last 3 samples, refreshed by a `clock:ping` every 60 s) and computes `left = deadlineAt − (Date.now() + offset)`, re-rendering on the second boundary with `setTimeout` (not animation frames, so background tabs keep time). Only the timer pill subscribes, so the question doesn't re-render every second.
- **One-minute warning:** when `left` crosses 60 s, the client plays `one-minute.mp3` once (unless muted), turns the pill warning colour, shows a toast and announces it via `aria-live`. Audio is unlocked on the Start click; after a refresh there is no Start click, so the first `pointerdown` or `keydown` on the page unlocks it (until then the chime may be blocked, the visual warning still shows). If the page loads with less than 60 s left, it shows the warning colour and the toast and announces it at once, without sound. The `aria-live` text changes only at 5 min, 1 min and 0 (`TIMER_ANNOUNCE_AT_SEC`); 60 s is `ONE_MINUTE_WARNING_MS`.
- **At zero:** the client stops accepting input, shows "Submitting your answers…", sends the waiting answers (at most 3 s) and calls submit. Offline, it keeps trying and submits on reconnect. A device that was offline may have missed a pause or a resume, so its 0:00 can be wrong: unless `attempt:watch` was answered on the current connection, a submit that only the timer asked for first asks for the clock, with `attempt:watch` or, when the socket is down or takes over 2 s, `GET /api/student/attempt`. If the exam is paused or time is left, the submit is called off and the student goes on; at the next 0:00 it is asked for again. A submit the student confirmed goes through on reconnect without this check. The server **does not depend on that call**: see auto-submit below. Saves arriving after `deadlineAt + graceSec` are refused.
- **Pause (live only):** `session:pause` (running and before `endsAt`) sets `state = 'paused'`, `pausedAt = now`, broadcasts `session:paused { pausedAt, serverNow }`. Clients freeze the display and block input ("Paused by your teacher"). Saves are refused while paused (`SESSION_PAUSED`). `session:resume` (`resumeClock`) adds `d = now − pausedAt` to `endsAt`, to every open attempt's `deadlineAt` (one UPDATE, in the same transaction as the session's), and to `pausedTotalSec`. The same UPDATE adds `now − greatest(pausedAt, startedAt)` to each attempt's `pausedMs`, so a student who joined during the pause is only credited from their start. It then re-arms each open attempt's timer and the session's end timer, then broadcasts `session:resumed { endsAt, serverNow }`. Timers that fired during the pause did nothing (the session was paused). Each command writes an audit entry (`session.paused`, `session.resumed`).
- **Auto-submit without the browser** (`DeadlineScheduler`, in-process, decided):
  - **Wiring:** `DeadlineScheduler` lives in `SchedulerModule` (in `realtime/deadlineScheduler.ts`), which depends only on Prisma and provides `KeyedLock`, so `AttemptsModule`, `SessionsModule`, `IntegrityModule` and `RealtimeModule` can all use it. It can't import the attempts service or the session commands, so `AttemptsService.onModuleInit` registers the finalizer (`setFinalizer`) and `SessionCommandsService.onModuleInit` registers the live ender (`setLiveEnder`) and the window closer (`setWindowCloser`). Options come from the `SCHEDULER_OPTIONS` token (`sweepIntervalMs`, `retryMs`, `now`, and `bootRecovery`, off only in tests without a database).
  - **Exact timeouts:** one per in-progress attempt for `deadlineAt + graceSec`, armed when the attempt is created (`armAttempt`), and one per scheduled session for `closesAt` (`armWindowClose`, armed by `PublishService` for a new scheduled session and by boot recovery; cleared by `sessionEnded` when the teacher ends early). Live sessions get one too, for `endsAt + graceSec` (`armSessionEnd`, armed by Start and again by Resume, which replaces it; cleared by `sessionEnded`). It calls the live ender (`SessionCommandsService.endIfDue`), which under the session's lock ends the session with reason `time` only if it is still running, not paused and past `endsAt + graceSec` (too early: armed again; paused: nothing, resume arms it). An end that fails is logged and tried again after `SWEEP_INTERVAL_MS` until it succeeds, since the sweeper only submits attempts and never ends a session; not when the session ended meanwhile or a resume armed a later time. Node handles thousands of timers cheaply. Timeouts longer than `MAX_TIMEOUT_MS` (2³¹ − 1 ms, about 24 days) are capped and re-armed. A timer that fires before the scheduler's clock reaches its due time (Node can run one a millisecond early) re-arms for the rest instead of firing, so a window close never finds `closes_at` still ahead and gives up. Timers are `unref()`'d.
  - **Sweeper:** while at least one attempt is in progress (an in-memory counter: `attemptsOpened(n)` after attempts are created (a scheduled start, a live Start's batch, a late join), `attemptClosed` on finalize; at boot it is set (not added to) from the database's count of in-progress attempts with a deadline), every 15 s (`SWEEP_INTERVAL_MS`) `SELECT` up to 500 ids of attempts `WHERE status='in_progress' AND deadline_at + grace < now()`, then finalize each one (errors are logged per attempt; the next sweep tries again). The grace is `settings->>'graceSec'`, clamped to 0–30, default 5; paused sessions and null deadlines are left out. A sweep that finds nothing overdue re-reads that count, so a drifted counter corrects itself. When the counter reaches 0 the sweeper stops, so Neon can sleep.
  - **Lazy enforcement:** `GET /api/student/attempt`, `attempt:watch` and `GET /api/student/attempt/result` finalize an overdue attempt first, then answer as submitted. `answer:save` finalizes it too, then still answers `DEADLINE_PASSED`.
  - **Paused sessions are skipped** by the sweeper, lazy enforcement and boot recovery: an attempt's `deadlineAt` only moves on resume, so during a long pause it can already lie in the past. `isPastDeadline` and `timeLeftMs` (`packages/shared/src/session/deadline.ts`) take the session's `pausedAt` for this.
  - **Boot recovery** (`onApplicationBootstrap`, in the background so the API starts while the database wakes): count the in-progress attempts, finalize the overdue ones, re-arm the others, arm `closesAt` for open scheduled sessions and end the ones whose window already closed and, for running live sessions that aren't paused, arm the end timer at `endsAt + graceSec` or end the ones already past it with reason `time` (one that fails is tried again as above; catches up after a restart or a cold start; a log line says how many). Paused live sessions wait for their resume. If recovery fails (Neon may still be waking), it is logged and runs again after `SWEEP_INTERVAL_MS` (15 s) until it succeeds; it only sets counts, replaces timers and ends what is due, so repeating it is safe (step 3.5).
  - **Window close** (step 3.5): scheduled sessions get a timeout at `closesAt` that calls the window closer (`SessionCommandsService.closeWindow`). Under the session's lock, one transaction sets `state = 'ended'`, `endedReason = 'window_closed'`, `endedAt = closesAt` (however late it runs), only `WHERE state IN ('scheduled', 'open')` and once `closesAt` has passed, and writes the audit entry `session.ended` (actor `system`, metadata `{ reason: 'window_closed' }`). After the commit it sends `session:ended { reason: 'window_closed' }` to both rooms and `sessions:changed` to the owner, then starts the results-ready email without waiting for it (step 6.4, see Email). A close that fails is logged and tried again after `SWEEP_INTERVAL_MS`, since no sweep looks at windows.
    - It doesn't submit attempts. They already have `deadlineAt ≤ closesAt`, so their own timers and the sweeper submit them after the grace, with reason `time_up` (the window close itself never submits with `window_closed`). So `session:ended` reaches a student before their attempt is finalized, and a page inside the exam doesn't leave on it: its own timer sends the last answers and submits, or `attempt:submitted` moves it on.
  - **Shutdown:** `beforeApplicationShutdown` stops every timer (retries too) and the sweeper, and waits for the work already running (finalizes, session ends, window closes, results-ready emails) and anything that work starts meanwhile, before Prisma disconnects.
- **Locks:** `lib/keyedLock.ts` is an in-memory mutex per key: functions with the same key run one after another, other keys don't wait. Key spaces: `attempt:<id>` (finalize and monitoring events, step 6.1) and `session:<id>` (session commands and timeouts, so their load → save never interleave). DB conditions (`FOR UPDATE`, `WHERE state = …`) are the second line of defence.

## Grading (`packages/shared/src/grading/`, `modules/grading`)

Pure functions with exhaustive unit tests, run on the server only against the attempt's frozen version:

| Type | Correct when | Points |
| --- | --- | --- |
| MCQ (single answer) | `response.optionId === correct.optionId` | all or nothing |
| True/False | `response.value === correct.value` | all or nothing |
| Fill in the blank | `normalize(response.text)` equals `normalize(a)` for any accepted `a` | all or nothing |

`normalize(s, rules)`, in this order: curly quotes become straight (phones type them on their own), Unicode NFKC except on superscripts and subscripts (so `10⁵` is not `105`; a teacher who accepts `10^5` adds it), lowercase unless `caseSensitive`, strip diacritics if `ignoreAccents` (default true), strip punctuation `.,;:!?'"()` if `ignorePunctuation`, collapse whitespace to one space and trim. An answer that normalizes to nothing is never correct. Unanswered = 0. Score = sum of points; percent = round(score / maxScore × 100). No negative marking, no partial credit in v1.

**Regrade:** if a teacher fixes an answer key, they publish a new version; past attempts keep their version and score. A per-session "Accept another answer for question N" regrade (adds an accepted alternative to that session's grading and re-scores) is a v1.1 candidate; nothing in the data model blocks it.

**Manual override per answer:** in the v1 plan, but the teacher must not see per-question student answers (decided 2026-12-09), so there is no override UI in v1. See SPEC.md › Open questions.

---

## Live classroom (`modules/live`, `realtime/handlers/live.handlers.ts`)

- **Teacher view** (`/sessions/[id]/live`) joins socket room `session:<id>:teacher` with `live:watch { sessionId }` (owner only, `NOT_FOUND` otherwise). The handler checks ownership, joins the room, then reads the snapshot, so no change falls between them. Ack carries a full snapshot: session, counts, roster rows, `serverNow`; there is no REST route for it. `live:unwatch` checks ownership again and leaves the room.
- **Roster row:** `{ participantId, name, joinedAt, status: 'waiting'|'answering'|'submitted'|'disconnected', answered, total, score, submittedAt, flagCount, lastFlag, noFullscreen }`. `lastFlag` is the latest flag, never a blocked action. `noFullscreen` says the browser has no full screen (Strict); it is not a flag. Exact types in SOCKET-EVENTS.md. What a flag is: Monitoring › What counts.
- **Status** (`modules/live/rosterStatus.ts`): `submitted` if the attempt is submitted, else `disconnected` if not present, else `answering` if the attempt is `in_progress`, else `waiting`. Counts: `joined` is every participant row; `waiting`/`answering`/`submitted`/`disconnected` count rows by status; `flagged` counts rows with `flagCount > 0`.
- **Flags** (`modules/integrity/flagSummary.ts`): `flagCount` = `attempts.violationCount` + the stored `multiple_devices` rows. It is computed when read, not stored. `loadFlagSummaries` reads a whole session with one query grouped by attempt and type, so a roster load, up to one a second, never reads every event. The students list and the details pop-up use the same function, so the numbers agree.
- **Presence** (`realtime/presence.ts`, in memory): participant → set of socket ids + `lastSeenAt`. Present while a socket is open and for 10 s (`PRESENCE_GRACE_MS`) after the last one closes; then `disconnected`. A REST join also counts as seen for those 10 s, so a fresh joiner shows `waiting` before their socket opens. Rebuilt naturally after a restart as clients reconnect; `participants.lastSeenAt` is persisted every 30 s (`PRESENCE_PERSIST_MS`), only while someone is connected, and when a grace period runs out.
- **Batching** (`realtime/rosterBatcher.ts`): a REST join (same-device rejoin too), a student socket connecting and a presence change (grace ran out, or back from disconnected) queue the participant's row. The first change after at least 1 s of quiet flushes after about 50 ms; later ones at the last flush + 1 s (`ROSTER_BATCH_MS`). One `roster:update { counts, rows }` per flush, with changed rows only; counts (`joined`, `waiting`, `answering`, `submitted`, `disconnected`, `flagged`) ride on the same message. For a live session in `lobby` the flush also sends `lobby:count { waiting }` to the students, at most once every 2 s (`LOBBY_COUNT_INTERVAL_MS`) with a trailing emit carrying the latest value; scheduled sessions never get it. An attempt created (Start or a late join), an answer save that changed something a finalize that submitted an attempt and a new monitoring event queue the row too. When the roster can't be loaded nothing is sent: its changes are kept and tried again after 5 s (`ROSTER_RETRY_MS`), or with the session's next change.
- **Wiring:** `PresenceModule` (`realtime/presence.module.ts`, `@Global`, Prisma only) and `RosterModule` (`realtime/roster.module.ts`, `@Global`, imports `LiveModule`) are global so `StudentService` (join) and the gateway share them without importing the live module. `RealtimeModule` imports `LiveModule` for the handlers. `LiveModule` holds `live.service.ts` (ownership, snapshot, rows), `live.serializer.ts` (the teacher's `RosterRow`, never answers) and `rosterStatus.ts`. Room names are in `realtime/rooms.ts`.
- **Commands** (`SessionCommandsModule`: `modules/live/sessionCommands.service.ts`, handlers in `realtime/handlers/session.handlers.ts`, teacher sockets only, owner only (`NOT_FOUND` otherwise), each under `keyedLock` `session:<id>`, each transition one conditional UPDATE so a race gets `INVALID_TRANSITION`): `session:start`, `session:pause`, `session:resume` (Taking an exam › Start; The clock › Pause) and `session:end`. Every event goes to both rooms after the commit, and `sessions:changed { sessionId }` goes to the owner's `teacher:<userId>` room (step 3.4).
- **End** (`session:end`, any mode, any state but `ended`; the live end timer uses the same path with reason `time`): finalizes every open attempt, three at a time (`SUBMIT_CONCURRENCY`; the database pool has 5 connections, so 2 stay free for everyone else), with `teacher_ended` (or `time_up`), each through `finalize` (its own lock, idempotent, so a student who submits at the same moment is submitted exactly once), then conditionally UPDATEs the session to `ended` (`endedAt`, `endedReason`, `pausedAt = null`, join code released) with the audit entry `session.ended`, then runs a second finalize pass for anything that slipped in meanwhile (a scheduled student pressing Start). It clears the session's end and window timers, broadcasts `session:ended { reason, serverNow }` (students go to their score, the teacher sees "Exam ended" with a link to results) and acks `{ submitted }`, counting only the attempts this end submitted. If one attempt fails, no more are started and the end fails with the session unchanged; the attempts already submitted stay submitted and the teacher can try again. The same command cancels a lobby that won't be used (**Cancel session**): there is nothing to submit, and the waiting students see that the exam is closed.
- **Cap:** the 151st join gets `SESSION_FULL` ("This session is full"). Students who left still count (they hold an attempt).
- Phone layout keeps only name, status and flag columns (DESIGN-NOTES §4.3).

## Scheduled exams

- Students can open the link any time. Before `opensAt`: "This exam hasn't opened yet" with the open time in the student's local zone. After `closesAt` or teacher end: "This exam is closed".
- **Start screen** (`ScheduledStart` in `features/exam/ExamScreen.tsx`, step 3.5): it opens the student's socket, so the roster shows them as Waiting; the socket closes when the exam opens its own. `session:ended` (any reason), or the server's clock reaching `closesAt` in case the event was missed (`runAtServerTime`, which waits for a first server time so a wrong device clock can't close the page early), replaces it with "This exam is closed". While a Start request is under way its answer decides. A student who was offline when the teacher ended early learns it on pressing Start, or at `closesAt`.
- Teachers watch a scheduled session on the same live view (roster without Start/Pause). While the window is open, **End exam now** (`session:end`, with the same confirm dialog as live) closes it early; an upcoming session has no End button. No event marks the opening, so the page sends `live:watch` again 500 ms after the next `opensAt` or `closesAt` still ahead (`nextBoundary`), once per boundary, with no polling. The roster keeps updating after the end, so the last submits show (step 3.5).
- When the window closes by itself (`window_closed`), at least one student started and `notifyResultsReady` is on, the teacher gets the results-ready email (step 6.4, see Email). Not when the teacher ends the exam early.

## Monitoring (proctoring) (`apps/web/src/features/exam/monitoring/`, `modules/integrity`)

Browser signals only (decided). Levels per session:

| Level | Client does | Server does |
| --- | --- | --- |
| Off | Nothing: no notice, no listeners, nothing blocked, nothing sent. | Stores nothing: an event is answered `{ ignored: true }`. Devices aren't compared. |
| Standard (default) | Shows "Monitored exam · tab changes are recorded" on the Start screen, in the live lobby and in the exam footer. Reports a hidden page (`tab_hidden`) and a window without the focus for more than 2 s (`window_blur`), both with the duration. Blocks and reports copy and cut (`copy_blocked`), paste (`paste_blocked`) and the context menu (`context_menu_blocked`), the answer box included. | Stores `integrity_events`, raises `violationCount` when the student left the exam, and logs **multiple devices** (`multiple_devices`, below). Queues the roster row. Full-screen events are ignored. |
| Strict | Standard, plus full screen to start and to continue: an overlay blocks the exam until the page is in full screen, and leaving it is reported (`fullscreen_exit`, with the duration). Where the browser can't, a notice shows and `fullscreen_unsupported` is reported once. | Standard, plus if `strictAutoSubmitAfter = N`, the Nth violation finalizes with reason `violations`. Only one open connection per attempt: a newer one closes the older ones with `participant:replaced`. |

Built in step 6.1; what the teacher sees (Reports, below) in step 6.2.

**What counts**

- **Violations** (`VIOLATION_TYPES`) are `tab_hidden`, `window_blur` and `fullscreen_exit`. They raise `violationCount`, the only number the Strict limit looks at.
- **Flags** (`PARTICIPANT_FLAG_TYPES`) are the violations and `multiple_devices`. `flagCount` counts them. Another device never submits an exam.
- **Other events** are the blocked actions and `fullscreen_unsupported`. They are stored and listed in the timeline, but never counted. `TIMELINE_EVENT_TYPES` is the flags and these. The three lists are in `packages/shared/src/types/realtime.ts`.
- **One absence is one violation** (`monitoring/watchPage.ts`), from leaving until the page is visible and has the focus again. One tab switch can hide the page, take its focus and end full screen, in any order: hidden wins over a lost focus and over leaving full screen up to 1 s before (`INTEGRITY_MERGE_MS`), and leaving full screen wins over a lost focus.
- A reload or a navigation also hides the page, but is not reported (`pagehide` comes first).
- **Nothing during a pause.** The client stops watching and holds what is queued; the server ignores events while the session is paused. A student still away when the exam resumes is watched again from their return.
- **Nothing past the deadline.** From `deadlineAt` on, events are ignored: during the grace only answers still count, and the attempt ends with `time_up`.

**Sending** (`monitoring/integrityQueue.ts`)

- An event is sent when the student leaves, so the teacher sees it at once and Strict acts even if they never return. On return the same `type` and `at` go again with `durationMs`: the server fills in that row and doesn't count it again.
- The server compares the browser's `at` values, not arrival times: two events of one type less than 1 s apart are one. So a resend after a lost ack never counts twice, and events kept while offline stay apart when they arrive together. The stored `at` is the server's time on arrival, so an event sent after a drop shows the time of the reconnect.
- **Answers first.** An event may submit the exam, so `settle()` (`useAnswer`) first sends the waiting answers and waits until they are saved, at most 3 s (`SETTLE_TIMEOUT_MS`), without locking the input.
- Events wait on the device while the student is offline, the exam is paused or it is being submitted: one `localStorage` key per event (`gr_ie_…`, SECURITY › Privacy), because that write is done before a closing page is gone. At most 100 wait; past that the oldest that isn't a violation is dropped first. They are sent one at a time, within the rate limit. A lost ack, `RATE_LIMITED` or `INTERNAL_ERROR` sends the event again after 2 s; an ignored event or any other refusal is dropped.

**On the server** (`modules/integrity/integrity.service.ts`): checks, then, under `keyedLock` `attempt:<id>` and in one transaction with the attempt's row locked, merges or inserts the event and raises the count. Past 500 rows violations still count, without a new row. At the Strict limit it calls `finalize(id, 'violations')` after releasing the lock, because `finalize` takes the same one. A resend finishes a submit that a restart interrupted. If the student submitted first, their result stays.

**The auto-submit limit is the teacher's.** The student payload doesn't carry `strictAutoSubmitAfter` and no student screen shows the limit or a count. The result screen says why the exam was submitted (DESIGN-NOTES §4.6).

**Full screen in Strict** (`monitoring/fullscreen.ts`, `useFullscreen.ts`)

- A scheduled exam asks for it inside the **Start exam** click. A live exam has no such click and a refresh ends full screen, so there an overlay asks for a tap first; that first entry is not a violation.
- After leaving, the overlay asks the student to return. Behind it the exam is `inert` and the N / P / F keys are off, but the timer runs on and the exam still submits at zero. The pause overlay wins over it.
- **Nobody is locked out.** Without a Fullscreen API (iPhones), or when the browser refuses after a tap on the overlay or doesn't answer within 3 s, the exam goes on with a notice and `fullscreen_unsupported` is stored once per attempt.
- The page leaves full screen by itself when the exam ends or is left; that is not reported.

**Multiple devices** (`modules/integrity/devices.service.ts`) are found by the server from the participant's open sockets, when a student socket connects and on `attempt:watch` (a lobby socket is open before there is an attempt). With one socket nothing is read.

- Different user agents: logged at once.
- Only the IP address differs: often one phone changing network, so it is logged only if both sockets are still open after 60 s (`MULTIPLE_DEVICES_CONFIRM_MS`). Two tabs of one browser are one device.
- One row per attempt and pair of devices, however often they reconnect. During a pause nothing is stored; the pair is looked at again after 60 s while both stay open.
- **Strict allows one connection:** the newest stays and every older one is closed, a second tab of the same browser included. Unlike a rebind to another device, the old tab's token still works, so reloading it takes the exam back. An IP-only difference isn't logged, since the older socket is gone; another browser is, except during a pause.

**Reports** (step 6.2; layout and copy in DESIGN-NOTES §4.7 and §4.8)

- **Live roster:** the latest flag, else "No full screen" in grey, else "None". The stat line counts the flagged students.
- **Submissions list:** the number of flags, in the same order of preference. The Flagged and No flags filters go by `flagCount`.
- **Student details pop-up:** the timeline, every event of `TIMELINE_EVENT_TYPES` with the server's time and, when measured, the duration.
- Each of the three says that flags are signals, not proof. The exports have no monitoring column.
- **Never sent to the teacher:** the `details` of an event, which hold the browser's own time, which part of the devices differed and the `pairHash`. The schemas are strict, so an added field fails.
- **How fast:** after a quiet second a flag shows on the roster within a second of the server receiving it. In a busy class the batch rule (Live classroom › Batching) can add up to 1 s and the query.
- **Past 500 rows** only violations still count, so `flagCount` can be more than the flags in the timeline. The pop-up then says that the list is incomplete.

---

## Import and OCR pipeline (`modules/imports`, `workers/import`)

```
Teacher browser                     API (Node)                                  Python child process
  │ POST /api/imports/upload-url ─▶ checks exam owner and limits, makes key, presigned PUT (5 min)
  │   ◀── { key, url, headers, expiresAt }
  │ PUT file ─────────────────────────────────────────────────▶ B2 (private bucket)
  │ POST /api/imports {examId,key,name} ─▶ HEAD object: size ≤ 20 MB; download to /tmp;
  │                                 magic bytes = %PDF or PK(docx with word/document.xml);
  │                                 ZIP checks; SHA-256; one transaction: job status=queued
  │                                 + storageBytes; jobQueue.wake()
  │                                 ── spawn `python -m gradify_import --in /tmp/x --max-ocr-pages N` ─▶ extract, OCR, parse
  │ ◀── socket import:progress ──── reads JSON lines from stdout (stage, progress)  ◀── {"stage":"ocr","progress":40,"page":2,"pageCount":4}
  │                                 keeps the latest partial line in memory        ◀── {"stage":"partial","drafts":[...],"pageSizes":[[595,842],...]}
  │                                 final JSON → import_drafts rows; status=review ◀── {"stage":"done","pageCount":4,"pageSizes":[...],"scannedPages":[2],"ocrPages":[2],"skippedPages":[],"drafts":[...]}
  │ ◀── socket import:done ───────── (+ import-finished email when the teacher has it on)
  │ GET /api/imports/:id/drafts ───▶ the drafts only
  │ GET /api/imports/:id/pages/:n ─▶ { url, expiresAt }: PNG rendered on demand ── spawn `--render-page N --out p.png` ─▶ render
  │ PATCH draft / approve / remove ▶ pending ⇄ approved; nothing is a question yet
  │ POST /api/imports/:id/add-to-exam ▶ approved drafts → questions (source=import), one transaction; job → done
```

- **Upload (step 4.1):**
  - `POST /api/imports/upload-url` `{ examId, fileName, contentType, size }`: the exam must be the teacher's (else `NOT_FOUND`), then `uploadMaxBytes` and `storageBytes` are checked. Uploads that never became a job count towards `storageBytes` too: each call lists `imports/<userId>/`, deletes every version of the originals with no job that are older than `IMPORT_UNCLAIMED_DELETE_AFTER_MS` (1 hour, read from the upload id, a UUIDv7) and adds the size of the younger ones to the check. This runs on each call, with no timer, so at most an hour of unclaimed uploads is ever stored. The key is `imports/<userId>/<uploadId>/original.<ext>`, the extension taken from the content type. Answers `200 { key, url, headers: { Content-Type, Content-Length }, expiresAt }`; the browser PUTs the file with exactly those headers.
  - `POST /api/imports` `{ examId, key, name }`: the key must match the caller's user id (else `NOT_FOUND`) and not be used by a job yet. An upload id older than `IMPORT_CLAIM_WINDOW_MS` (30 min, shorter than the sweep's hour so a sweep never deletes a file being checked) has every version deleted and answers 400 `IMPORT_FILE_INVALID`. Then HEAD (1 byte to 20 MB), download to a temp dir and inspect: `%PDF-`, or a ZIP with `word/document.xml` and no `vbaProject.bin`, at most 1,000 entries and 100 MB uncompressed (read from the central directory); SHA-256 of the file. A file that fails has every version deleted and the call answers 400 `IMPORT_FILE_INVALID`. Otherwise one transaction creates the job (`status=queued`, its id is the upload id from the key) and adds the size to `storageBytes`, answering `201` with the job (never the key). If that transaction fails for any reason (over the limit, the exam deleted meanwhile, the database), every version of the file is deleted, unless the failure is a unique violation, which means another request just made a job with this key. The temp dir is removed in `finally`. The presigned PUT still works for a few minutes after the check, so the stored SHA-256 (`fileHash`) is what the file is trusted by: the runner and the page renderer hash the file again after each download and refuse one that changed.
  - `GET /api/imports/:id`: owner only, else `NOT_FOUND`. The view (`importJobViewSchema`) adds `pageCount` (null until the worker knows), `scanned` (any entry in `scannedPages`), `draftCount`, `needsAttention` (drafts with at least one flag) and `canRetry` (`failed` and `retriedAt` null); since step 4.5 also `kind` (`pdf`/`docx`, from the stored MIME type), `pageSizes` (null for DOCX and until known), `skippedPages`, `approvedCount` and `canReview` (`review`, or `failed` with drafts kept). The counts leave out removed drafts. Never the key.
  - `POST /api/imports/:id/retry` (step 4.4, no body): a failed job goes back to the queue, once. Owner only, else 404 `NOT_FOUND`; a job that isn't `failed` or was already retried answers 409 `IMPORT_NOT_RETRYABLE`. One transaction sets `retriedAt`, `status=queued`, `attempts=0` and clears `error`, `stage`, `progress`, the page columns and the times, and deletes the drafts the teacher hasn't touched; approved, edited, removed and already added drafts stay (step 4.5, see Review and approve); then `wake()`. Answers `200` with the view. The same upload is read again.
  - Rate limits per teacher: create and retry share one bucket, 10 imports an hour (`IMPORT_RATE_LIMIT`); upload URLs count apart, 30 an hour (`IMPORT_UPLOAD_URL_RATE_LIMIT`), so choosing a file again costs no import. A refused upload shows the API's message and when to try again (`Retry-After`), with no Try again button.
  - Not built yet: the duplicate-file check (by SHA-256), a later step.
- **Limits:** 20 MB per file, 50 OCR pages per month (`usage_counters.ocrPages`, counted per page actually OCR'd: the runner adds the length of the done line's `ocrPages` in the same transaction that writes the drafts; a failed run adds the pages OCR started, since its drafts are kept). A file needing more OCR pages than remain is processed up to the limit (`--max-ocr-pages N`, the pages left this month); the pages past it come back in `skippedPages` and are listed as "Not read: monthly scan limit reached".
- **Child process sandbox (`lib/importProcess.ts`, step 4.4):** `python -I -m gradify_import --in <temp>/input --max-ocr-pages N` (`-I`: isolated mode, no `PYTHON*` variables, user site-packages or working directory on `sys.path`), never through a shell. The environment is an allow-list, nothing inherited: `PATH`, `LANG=C.UTF-8`, `PYTHONUNBUFFERED=1`, `PYTHONDONTWRITEBYTECODE=1`, `OMP_THREAD_LIMIT=1`, `TMPDIR`/`TEMP`/`TMP` = the job's temp dir, and `SYSTEMROOT` on Windows; so no secrets, no `DATABASE_URL`, no storage keys. `cwd` = a fresh temp dir per job (`gradify-job-*`), holding the downloaded upload. On Linux the command is wrapped in `prlimit --as=<IMPORT_MAX_MEMORY_KB × 1024> --cpu=240` (≈ 300 MB address space, 240 s CPU); other platforms run the worker without memory and CPU limits and log a warning once (local development only; production is the Linux image). The child gets its own process group, and the whole group (Tesseract included) is killed on the wall-clock timeout (5 min, `IMPORT_TIMEOUT_MS`), when the run's stdout passes 64 MB (`IMPORT_STDOUT_MAX_BYTES`) or one line passes 16 MB (`IMPORT_STDOUT_LINE_MAX_BYTES`; a done or partial line of 200 drafts at the maximum lengths fits), on a line that isn't valid JSON or that `importWorkerLineSchema` refuses (also any line after done or error), and on shutdown. The Docker image runs the API as a non-root user. The temp dir is deleted in `finally`.
- **Extraction (Python):**
  - PDF: PyMuPDF (`fitz`) text with positions per page. A page with < 20 characters of text is treated as scanned and read by `gradify_import/ocr.py`: rendered to a grayscale image at 200 DPI (lower when the page would exceed 25 megapixels), annotations left out, OCR'd with Tesseract 5 (`pytesseract`, `--oem 1 --psm 6`, `eng`), **one page at a time**, image freed before the next. Its OCR lines replace the page's few text-layer lines.
  - OCR limit: scanned pages are read in page order, at most `--max-ocr-pages N` of them (omitted: no limit; 0 or less: none); the rest are skipped. Tesseract missing on the server is an operator error: traceback to stderr, then the `unreadable` error line.
  - DOCX: `python-docx` paragraphs, numbering and tables; images inside DOCX are ignored in v1.
- **Parsing** (`gradify_import/parse.py`, golden-file tested): splits on question numbering, detects options, True/False, blanks and an answer key to fill `proposedCorrect`. Each draft gets `confidence` (0–1) and `flags`. **No correct answer is ever guessed**: without an answer key or inline answer, `proposedCorrect` is null and the draft is flagged `no_answer`. The forms read (step 4.6 added the less common ones):
  - Numbering: `1.`, `1)`, `Q1`, `Q.1`, `Q-1`, `Question 1`, `Question 1 -`. The looser `1 -`, `1-`, `1 .` count only in sequence (the first question is 1, then exactly one more than the last) and never before a digit or an operator, so `2 - 1 + 3` on a wrapped line stays text. Other forms may skip up to 20 numbers.
  - Options, on their own lines or inline: `A.`, `A)`, `(A)`, `[A]`, `A]`, `A:`, `A -`/`A-`, in the schemes A–F, a–f, i–vi and I–VI (upper-case roman without `:`/`-`, which start dialogue lines). A 7th label is read only to flag `ambiguous_type` and drop it.
  - True/False: a trailing marker (`True/False`, `True or false`, `T/F`), a leading one (`T/F:`, `(True/False)`, `True or False:`), or exactly two options True/T and False/F.
  - Blanks: `____`, `……`, `....`, `[blank]`.
  - Answer key: a heading (`Answers`, `Answer key`, `Answers key`, `Key`, `Answer sheet`, `Solutions`, `Marking scheme`, `Correct answers`), its entries after it or on the same line (`Answer Key: 1. A 2. B`), or a trailing run of at least 2 short entry lines without a heading. Entries: `1. B`, `1) B`, `1 - B`, `1 – B`, `1: B`, `Q1. B`, `Q.1 B`, separated by spaces, commas or semicolons; compact `1B`, `1.B`, `1-B`, `Q1-B` only when every compact entry on the line has a one-token answer (a letter, a roman numeral, True/False), so `1. 2D shape` stays as written.
  - Inline answers: `Answer: B`, `Ans - B`, `Correct answer: B`, `(Answer: B)` at the end of a line; `Correct: B` and `The answer is B.` only up to 3 words and not on the stem's first line. An inline answer and a key that disagree give null.
  - Not read (they name no option safely): unlabelled bullet options, numbered options `1) 2)`, Yes/No as True/False, an inline label with no space after it (`C.Camel`, an OCR slip).
- **Flags and confidence** (`gradify_import/flags.py`): a draft with any line from OCR is flagged `ocr`. Confidence = 1 minus a penalty per flag (`ocr` 0.1, `no_answer` 0.3, `ambiguous_type` 0.3, `duplicate_options` 0.2, `too_long` 0.1) and 0.1 for a stem under 10 characters; an `ocr` draft also loses max(0, 0.8 − the mean Tesseract confidence of its lines, 0–1). Clamped to 0–1, 2 decimals; below 0.6 the draft is also flagged `low_confidence`.
- **Worker output (JSON lines, step 4.2):** one JSON object per stdout line, validated by the API with `importWorkerLineSchema` (`packages/shared/src/schemas/import.ts`).
  - Progress: `{ stage: "reading" | "ocr" | "finding_questions" | "matching_key", progress: 0-100, page?, pageCount? }`. One `ocr` line as each OCR page starts: `progress` = 10 + 40 × (pages read so far) / (pages to read), rounded down, `page` 1-based, `pageCount` the file's pages. No `ocr` lines when nothing is OCR'd.
  - Partial (step 4.5): `{ stage: "partial", drafts: ImportDraft[], pageSizes }`, the drafts found so far: once the text layer is read and again after each OCR page, left out while there are no drafts. Each replaces the one before. Not a progress stage: the runner only keeps the latest in memory, so a run that fails later still has what it found (Failure, below).
  - Done (last line, exit 0): `{ stage: "done", pageCount, pageSizes, scannedPages: number[], ocrPages: number[], skippedPages: number[], drafts: ImportDraft[] }`, pages 1-based. `pageSizes` (step 4.5): `[width, height]` in PDF points per page as displayed (rotation applied), null for DOCX; optional in the schema for older workers. Text-layer bboxes are mapped onto the rotated page, so they match it. `scannedPages` lists the pages with almost no text layer (< 20 characters), `ocrPages` those read with OCR, `skippedPages` those left unread because of `--max-ocr-pages`. The schema checks that `ocrPages` and `skippedPages` don't overlap and together are exactly `scannedPages`.
  - Error: `{ stage: "error", code: "unreadable" | "empty" | "too_large" }`, then exit 1.
  - Draft (`importDraftSchema`): `position` (1-based), `page` (1-based; always 1 for DOCX), `bbox` (`[x0, y0, x1, y1]` in PDF points, or null for DOCX), `rawText`, `proposedType` (`mcq` / `true_false` / `fill_blank`), `stem`, `options` (mcq: 2-6 `{ id: "o1".."o6", text }` in label order; true/false: `[true, false]`; blank: `[]`), `proposedCorrect` (`{ optionId }`, `{ value }`, `{ accepted: string[] }` (1-10, each up to 100 characters) or null), `confidence` (0-1), `flags` (sorted, unique).
  - Text limits are the question limits: a stem over 2,000 characters or an option over 500 is cut and the draft flagged `too_long`. Characters are counted as the API's zod counts them, in UTF-16 code units (a character outside the BMP, such as math italic 𝑥, is 2), and a cut never splits one; NUL characters are removed. A question with more than 6 options keeps the first 6 and is flagged `ambiguous_type`.
- **Duplicates:** the worker flags `duplicate` on drafts of the same file whose normalized stems match (case, punctuation and spacing ignored) and `duplicate_options` on an MCQ with two equal options. The API adds `duplicate` when a draft matches an existing question in the exam (a later step).
- **Golden tests:** `workers/import/tests/fixtures` holds generated PDF and DOCX papers, including scanned PDFs (pages as images only), which `tests/make_fixtures.py` renders from `tests/fixture_specs.py` without needing Tesseract; `tests/golden` holds the drafts a careful reader expects. `pnpm py:test` needs Tesseract with `eng` data on PATH and fails, never skips, without it (CI installs it). `pnpm py:test` prints field accuracy per fixture; each fixture must reach 80 % and all of them 95 %, and a draft with an answer the golden file doesn't have fails its fixture. A parser rule added for a new pattern comes with a fixture that uses it (step 4.6: `pdf_key_variants`, `docx_option_colon`, `pdf_q_dot_numbering`).
- **Memory test (`tests/test_memory.py`, step 4.6):** runs the worker on the largest scanned fixture (`pdf_scanned_*.pdf` by size; `pdf_scanned_large`, 4 dense A4 pages) the way `importProcess.ts` does: the same fixed environment (checked against the source), its temp dir as `cwd`, and the address-space and CPU limits set with `setrlimit` (what `prlimit` does), so Tesseract inherits them. It asserts a full done line and reports peak RSS and each process's VmPeak against `IMPORT_MAX_MEMORY_KB`. Linux only (CI, or Docker on other machines, see README); elsewhere it skips. The dev and CI venvs keep numpy, which the production image uninstalls, so the test adds `OPENBLAS_NUM_THREADS=1`: otherwise OpenBLAS's per-CPU threads alone break the limit, and the figure it reports is slightly above production. Measured at step 4.6: worker VmPeak 167 MB with the production image's packages (239 MB with numpy), Tesseract 70 MB, peak RSS of worker plus Tesseract together 172 MB, against the 300,000 KB limit.
- **Page render (`gradify_import/render.py`):** `python -m gradify_import --in f.pdf --render-page N --out p.png` writes page N (1-based) as an RGB PNG at 150 DPI, longest side at most 2,000 px (A4: 1240 × 1755), annotations left out. Success is exit 0 with nothing on stdout. The same file checks as an import run (`empty`, `too_large`); a DOCX, a broken PDF or a page out of range gives `{ stage: "error", code: "unreadable" }` and exit 1. `--render-page` without `--out`, or the reverse, is a usage error.
- **Review and approve (step 4.5, `importReview.service.ts`):** every draft starts `pending`; nothing is approved for the teacher and nothing is published by importing. Approving marks a draft; only **Add to exam** makes questions. Every change locks the job row (`FOR UPDATE`) and checks the job is reviewable: `review`, or `failed` with drafts kept (else 409 `IMPORT_NOT_IN_REVIEW`). Owner only (job and exam), else 404 `NOT_FOUND`. A removed draft, or one already added, can't change (409 `IMPORT_NOT_IN_REVIEW`).
  - `GET /api/imports/:id/drafts`: `{ drafts }`, the drafts not removed in paper order (page, then position), each the builder's question (`type`, `stem`, `options`, `correct`, `points`, `explanation`, `matchRules`) plus `id`, `position`, `page`, `bbox`, `rawText`, `confidence`, `flags`, `status` (`pending`/`approved`) and `questionId` (`importDraftViewSchema`). Teacher only: it holds the correct answers. Readable in any status.
  - `PATCH /api/imports/:id/drafts/:draftId`: any of the builder's fields (`importDraftUpdateSchema`), merged into the draft and checked with `draftQuestionSchema` (as the builder saves an unfinished question); a new `type` starts from that type's options and answer unless they are sent. Marks it `edited` and makes it `pending` again. Answers the draft.
  - `POST /api/imports/:id/drafts/:draftId/approve`: the draft must pass `validateQuestion` (the builder's publish checks), else 422 `IMPORT_DRAFT_INVALID` with `details.issues` (the messages the builder shows). Answers the draft.
  - `DELETE /api/imports/:id/drafts/:draftId`: status `removed` (204); twice is fine.
  - `POST /api/imports/:id/drafts/approve-all`: approves every pending draft that passes `validateQuestion`; answers `{ approved, needsFixing, drafts }`.
  - `POST /api/imports/:id/add-to-exam`: one transaction: the approved drafts not yet added are checked again (422 `IMPORT_DRAFT_INVALID` with `details.draftId`), appended to the exam in paper order as questions (`source=import`, `importConfidence`, `importDraftId`; the exam's draft is touched like any builder edit), each draft gets its `questionId`, and the job becomes `done`. None approved: 409 `IMPORT_NOTHING_APPROVED`. Over 200 questions in the exam (`MAX_QUESTIONS`): 403 `LIMIT_REACHED`, nothing added. Answers `{ added, examId }`.
  - Retry and kept drafts (`draftMerge.ts`): a retry deletes only the worker's untouched drafts; approved, edited (`edited = true`), removed and added drafts stay. A removed draft stays removed (never listed or counted), so the next run doesn't make it again. When the next run stores its drafts, one that matches a kept draft (same page and normalized stem: trimmed, spaces collapsed, lower case) is skipped, and the new ones are numbered after the kept ones of their page.
- **Page images (step 4.5, `importPages.service.ts`):** `GET /api/imports/:id/pages/:n` (`n` 1-based, `pageParam`) answers `{ url, expiresAt }`. Owner only, else 404. A DOCX, a page past `pageCount` or a skipped page: 422 `IMPORT_PAGE_UNAVAILABLE`. The PNG is cached in B2 at `imports/<userId>/<jobId>/pages/<n>.png`; when it isn't there yet, the original is downloaded into a fresh temp dir, checked against `fileHash` (a changed file answers 422 and is never rendered; so does an original the lifecycle rule already deleted, while its cached pages still open), and the worker renders it (`--render-page`, Page render above) in the same sandbox as an import run (`pageRenderer.ts`), 20 s wall clock (`IMPORT_PAGE_RENDER_TIMEOUT_MS`), **one render at a time** in the process (a `KeyedLock` on one key; the cache is checked again once the lock is held). The output must start with the PNG signature and be at most 20 MB, then `StorageService.upload(key, buffer, 'image/png')`. A failed render answers 422 `IMPORT_PAGE_UNAVAILABLE` and logs the worker's code only, never its stderr. The URL is a presigned GET for 10 min with `Content-Disposition: inline` (`presignGet(key, { inline: true })`, only for these server-made PNGs; uploads stay attachments). 120 calls an hour per teacher, cached or not (`IMPORT_PAGE_RENDER_RATE_LIMIT`). Deleting the account deletes them with the rest of `imports/<userId>/`.
- **Failure:** `status = failed` and `error` holds an **error code**, never text; the client shows `ERROR_MESSAGES[code]` (decided in step 4.4). `IMPORT_FILE_INVALID` ("Upload a PDF or Word (.docx) file up to 20 MB.") when the worker answers `empty` or `too_large`, the stored file is over the size limit, or its SHA-256 no longer matches `fileHash` (uploaded again after the check: logged with `security: true`, the worker never runs); `IMPORT_FAILED` ("We couldn’t read this file. Try exporting it again as PDF.") for everything else: `unreadable`, a crash or non-zero exit, the timeout, invalid output or no done line, the stdout cap, storage unavailable, and a stuck job that ran out of attempts. The worker's stderr tail is logged, never shown. Crashes, timeouts, invalid output, the stdout cap and unexpected errors (storage, database) go to Sentry; bad files don't. **The upload is never deleted on failure**: the job stays listed and can be retried once (`POST /api/imports/:id/retry`, above), or the teacher uploads another file. **Nothing found is lost (step 4.5):** on a failure (worker error, crash, timeout, stdout cap, invalid output), the drafts of the latest partial line are stored in the same transaction that marks the job `failed` (with its `pageSizes` and `pageCount`), next to any drafts a retry kept, and the pages OCR started (the `ocr` progress lines' pages) are written to `ocrPages` and consumed from the monthly limit, since their drafts are kept; the teacher can review and add them (`canReview`). Boot recovery of a stuck job can't do this: the process that held its partial line is gone, so only drafts already kept count.
- **Original file privacy:** only the owner can get its signed URL; students never see it. Files are deleted from B2 30 days after their upload (lifecycle rule on `imports/`: hidden after 29 days, deleted 1 day later; B2 applies rules once a day; set up in README.md) or when the exam is deleted (`DELETE /api/exams/:id`: every version under each job's `imports/<userId>/<jobId>/`, after the commit, by `StorageCleanup.scheduleImportPurge`).

## Results, analytics and exports (`modules/results`, `modules/analytics`, `modules/exports`)

- `GET /api/sessions/:id/results` (owner; another teacher's or an unknown session is 404, a non-UUID id 400) → `SessionResults` (`sessionResultsSchema`, `packages/shared/src/schemas/results.ts`, step 5.1):
  - `session`: `id`, `examTitle`, `mode`, `state`, `versionNo`, `endedAt`.
  - `summary`: `submitted`, `participants` (everyone who joined the roster), `averagePercent`, `medianPercent`, `highestPercent` (the rounded mean, median and maximum of each submitted attempt's exact percent, in whole percents), `averageDurationSec` (rounded mean of `durationSec`). The four are `null` until someone submits.
  - `distribution`: 10 counts, bins 0–9, 10–19 … 90–100; an attempt's bin is `min(9, floor(score × 10 / maxScore))`.
  - `questions`, for each question of the session's version: `questionId`, `position`, `title` (the prompt, shortened), `type`, `percentCorrect` = correct answers ÷ submitted attempts (an unanswered question counts as wrong), `discrimination`, `averageTimeSec` and `commonWrongAnswer` (step 5.2, defined under Per question below).
  - `computedAt`: when the numbers were worked out.
- `GET /api/sessions/:id/students` (owner; same 404 / 400 rules) → `SessionStudents` (`sessionStudentsSchema`, step 5.2): `students`, one row per participant: `participantId`, `name`, `status` (`submitted`, `in_progress`, `not_started`, `voided`), `score`, `maxScore`, `percent`, `durationSec`, `submitReason`, `rank` (all `null` until the attempt is submitted), `flagCount` and `noFullscreen` (Monitoring › Reports). The query reads no answers, and the strict schema has no per-question field. **Rank** is competition ranking on each attempt's exact percent (ties share a rank, the next skips: 1, 2, 2, 4). Rows come by rank, then status (in progress, not started, voided), then name. Not cached: a plain read of participants and attempts, and the flag summaries.
- `GET /api/sessions/:id/trends` (owner; same 404 / 400 rules) → `SessionTrends` (`sessionTrendsSchema`, step 5.2): `sessions`, the 20 most recent sessions (`RESULTS_TRENDS_LIMIT`) of the same exam by the same owner, newest first, always including the current one: `sessionId`, `date` (`startedAt`, or `createdAt` if it never started), `versionNo`, `submitted`, `average`, `median` (as in `summary`, `null` with no submission) and `current`. Sessions can be of different versions, so each row names its version. The demo seed has an earlier ended run of Quiz 3, so the table shows on a fresh `pnpm db:reset`.
- **`session_stats` cache (`AnalyticsService`):** every finalized attempt (submit, timer, End exam now, close) calls `scheduleRebuild(sessionId)`: one rebuild per session at most every 1 s (`STATS_REBUILD_MS`), so ending a session that submits everyone costs one or two rebuilds; a change that arrives during a rebuild schedules one more. Nothing runs when no one submits (no idle work). `data` stores a **watermark** `{ submitted, lastSubmittedAt, participants }` next to the stats. On read, `getFresh` compares it to the same three numbers from cheap SQL, and recomputes (and stores) when the row is missing, unreadable or stale, so a GET never serves numbers older than the last submit, while the session runs or after it ends. The cache holds aggregates only, never a student's answers; answer keys from the version snapshot never leave the service. The results page follows a running session over the socket (docs/SOCKET-EVENTS.md, Results page), with no polling.
- **Per question** (pure functions in `modules/analytics/stats.ts`, from submitted attempts only). Aggregates only.
  - % correct (difficulty p).
  - **Discrimination** = p in the upper group minus p in the lower group, from −1 to 1 with two decimals. Each group has k = max(1, round(0.27 × N)) attempts (`RESULTS_DISCRIMINATION_GROUP_SHARE`). Attempts are ordered by exact percent, highest first, then by attempt id, so ties at the cut-off are stable. p = correct answers in the group ÷ k, and an unanswered question counts as wrong. `null` under 10 submitted attempts (`RESULTS_DISCRIMINATION_MIN_SUBMITTED`); the page shows "—".
  - **Average time** = mean `answers.timeSpentMs` over the saved answers with a time (> 0), in whole seconds; `null` without one. Time is only recorded with a save, so a question nobody answered has no time.
  - **Most common wrong answer**, from answers graded wrong:
    - MCQ: the option's text.
    - True/false: "True" or "False".
    - Fill in the blank: the answer in its normalized form (`normalize` with the question's match rules, empty ignored), only when at least 2 students gave it (`RESULTS_COMMON_WRONG_TEXT_MIN`), so one student's own words are never shown.
    - Ties go to option order, True before False, and typed answers alphabetically. `null` (shown "—") when there is no wrong answer to show.
- **Students tab** (step 5.2, `/students` above): rank, name, score, time, how it ended, flag count. **Submissions page** (step 5.3, `/sessions/:id/submissions`): the list reads `/students` above (name, score, `flagCount`, `noFullscreen`); the details pop-up (`?student=<participantId>`) reads `GET /api/sessions/:id/participants/:pid` (owner; `Cache-Control: no-store`; both ids `uuidParam`, so a non-UUID is 400) → `ParticipantDetails` (`participantDetailsSchema`, strict): `participantId`, `name`, `joinCode` (the session's stored code, kept after it ends), `status` (as `/students`), `score`, `maxScore`, `percent` (rounded whole percent), `startedAt`, `submittedAt`, `durationSec`, `submitReason`, `rank`, `rankedCount`, `monitoring` (the session's level), `flagCount`, `events` (`{ type, at, durationMs }[]`). Ownership is one `findFirst` on `{ id: pid, sessionId, session: { ownerId } }`: a participant of another session, another teacher's session or an unknown id is 404 `NOT_FOUND`. Score, percent, duration, reason and rank come from the same rows and competition ranking as `/students` (a private `rankedRows()`), so the pop-up's rank matches the Students tab; `rankedCount` counts the rows that have a rank (submitted attempts), for "4 of 38". `events` holds every event of `TIMELINE_EVENT_TYPES`, flags or not, ordered by `at`, without its `details`. `monitoring` tells an exam with monitoring off from a student with no events. Those fields only: the query reads no answers. **No endpoint returns another person's per-question answers to a teacher in v1** (decided). A test asserts the response shape.
- **Trends across sessions** (step 5.2): the "Across sessions" table on the Overview tab of the Results page compares the sessions of the same exam (`/trends` above: date, version, submitted, average, median), the current row marked "This session". It is hidden when the exam has only one session. Kept simple. The Analytics index (`/analytics`, step 5.3) has no endpoint of its own: it reuses `GET /api/sessions` and leaves out `scheduled` sessions, each linking to its Results.
- **Exports** (synchronous, streamed, rate limited 10 per minute per teacher, audited; never stored):
  - **Order of checks** (every export route): the id and query are validated first (a non-UUID id or a bad query is 400) → the per-teacher rate limit (`EXPORT_RATE_LIMIT`, one `exports` bucket shared by every export format, counted before the ownership check, like publish) → ownership (another teacher's or an unknown session 404) → load → the `results.exported` audit row (`metadata: { format }`) in its own transaction → headers → stream. Everything that can refuse happens before the first byte, so an error is still a JSON error; the audit row is written before streaming begins, so a download cut off midway is still audited. A failure while streaming cuts the response. Headers: the file's `Content-Type`, `Content-Disposition: attachment; filename="<ascii>"; filename*=UTF-8''<encoded>` (RFC 6266 / 5987), `Cache-Control: no-store`.
  - `GET /api/sessions/:id/export.xlsx?tz=<IANA zone>` (step 5.4, `modules/exports`, ExcelJS streaming `WorkbookWriter`). The query is strict (`exportQuerySchema`): only `tz`, a valid IANA zone of at most 64 characters, default `UTC`; anything else is 400. The web sends the browser's zone (left out when the browser can't tell it, such as `Etc/Unknown`, so the file falls back to UTC). Dates are written as the wall-clock time in `tz` (spreadsheet dates carry no zone) and the zone is named on the Summary sheet. Sheets, in order, each with a bold frozen header row:
    - "Students", one row per participant in the Students tab's order: Name, Score (out of N), Percent, Started, Submitted, Time taken, How it ended (`SUBMIT_REASON_LABELS`; for a student who hasn't submitted, the status from `ATTEMPT_STATUS_LABELS`, with score and percent left blank). **No monitoring column** (decided in step 5.4).
    - "Questions": Number, Type (`QUESTION_TYPE_LABELS`), % correct, Discrimination, Most common wrong answer (aggregates only, as on the Questions tab).
    - "Summary", Item / Value rows: Exam, Mode, Version, State, Started, Ended, Time zone, Students, Submitted, Average, Median, Highest, Average time, Generated.
    - Numbers, percents, dates and durations are real cells with number formats; never a student's per-question answer.
  - `GET /api/sessions/:id/export.pdf?tz=<IANA zone>` (step 5.5, `modules/exports/pdf`, pdfmake 0.3): the results report. Same order of checks, the same strict `exportQuerySchema` (`tz` is used for the times in the report and the filename date), the same `exports` bucket as `.xlsx`, and the audit row `results.exported` with `metadata: { format: 'pdf' }`; streamed. A4 portrait, Style C light colours (`pdf/theme.ts`), Plus Jakarta Sans 500/700/800:
    - Header: the logo tile and the `APP_NAME` wordmark, "RESULTS REPORT", the exam title, a meta line "mode · state · Version N · Started <date, time> (tz)" and "Generated <date, time>".
    - Five stat boxes: Submitted (x / y), Average, Median, Highest, Average time.
    - "Score distribution": the 10 bins as a vector bar chart.
    - "Questions" table: #, Question, Type, Correct, Discrimination, Avg time, Most common wrong answer (aggregates only, as on the Questions tab).
    - "Students" table, in the Students tab's order: # (the rank, shared on a tie, a dash until submitted), Student, Score, Percent, Time taken, How it ended. **No monitoring column and never a per-question answer.**
    - Table headers repeat on every page; the footer reads "`APP_NAME` · Results report" and "Page x of y". With no submission: "No submissions yet"; with no participant: "No students yet".
    - **Engine (`pdf/engine.ts`):** the fonts (`pdf/fonts/`: Plus Jakarta Sans 500/700/800 and Noto Sans 500/700, SIL OFL 1.1, `OFL.txt` and `OFL-NotoSans.txt` next to them) are bundled into the build as base64 and loaded through a private `gradify-font://` URL scheme. The `http` and `https` protocols are unregistered, the URL policy allows only those five fonts and local file access is refused, so nothing in a document can make the server fetch or read anything. No headless Chromium. pdfmake has no fallback per glyph, so `fontFor` (fontkit) checks each typed text (exam title, question titles, common wrong answers, student names) against Plus Jakarta Sans's character set and sets the whole text in Noto Sans when a character is missing (IPA letters such as ɔ/Ɔ, Greek, Cyrillic). Known limit in v1: scripts neither font has (Chinese, Japanese, Korean, Arabic, Indic, emoji) print blank in the PDF; the screen and the Excel file show them. A CJK font would add 10–20 MB a weight to the API, and pdfmake can't shape Arabic or Indic text or set it right to left.
  - Filenames: `<exam-title>-<YYYY-MM-DD>-results.<ext>`; the date is the session's start date in `tz` (else its end date, else today). Sanitised: the ASCII `filename` is the title NFKD-normalised with accents dropped, runs of anything but `A–Z a–z 0–9 -` turned into one `-`, at most 80 characters, "exam" if nothing is left; the UTF-8 `filename*` keeps the title as written without path, reserved or control characters (`filename.ts`).
  - **Formula injection:** every text cell (headers included) that starts with `=`, `+`, `-`, `@`, a tab or a carriage return gets a literal leading `'` (`xlsx/escapeCell.ts`), so Excel shows it and never runs it. Numbers, dates and blanks are written as they are (a negative number is never escaped).

## Free-plan limits and usage (`modules/limits`)

Limits live in `packages/shared/src/plans.ts` so Pro is a config change plus billing:

```ts
export const PLANS = {
  free: { examsPublishedPerMonth: 20, studentsPerSession: 150, attemptsPerMonth: 1000,
          ocrPagesPerMonth: 50, uploadMaxBytes: 20 * 1024 * 1024, questionsPerExam: 200,
          storageBytes: 500 * 1024 * 1024, resultHistoryMonths: 12 },
} as const;
```

- `LimitsService.check(userId, key, amount)` reads `usage_counters` for the current UTC month; `consume()` increments inside the caller's transaction. Periods reset on the 1st of each month (UTC). `storageBytes` is the exception: storage isn't monthly, so `check()` sums it over all of the user's periods (`consume()` still adds to the current one), less the `fileSize` of import jobs older than `IMPORT_FILE_RETENTION_MS` (30 days), whose files the lifecycle rule on `imports/` has deleted.
- Warning at 80% (dashboard meter turns amber; the optional email is postponed with the limits, see Email), soft block at 100% on **new** actions only. A running exam is never interrupted by a limit.
- The sidebar meter shows the most-used limit as a percentage ("41% · 412 of 1,000 attempts this month"). Settings › Plan and usage lists all of them. Both are hidden while `SHOW_PLANS` (`apps/web/src/lib/features.ts`) is `false` (SPEC.md, Free-plan limits).
- Ended sessions older than the plan's `resultHistoryMonths` are deleted by the cleanup (see Background work).

## Audit log (`modules/audit`)

`AuditService.record(tx, { actorType, actorId, action, targetType, targetId, metadata, client })` inside the same transaction as the action. Actions: `auth.signin`, `auth.signin_failed`, `auth.password_reset`, `auth.signout_all`, `exam.published`, `exam.deleted`, `session.created`, `session.started`, `session.paused`, `session.resumed`, `session.ended`, `participant.rejoin_allowed`, `attempt.submitted`, `results.exported` (`metadata: { format }`; an export changes nothing, so its row has a transaction of its own, written before the file streams), `account.deleted`. No viewer in the v1 UI; queryable by the operator. Retained 12 months.

- `AuditService` is the only code that writes `audit_logs`, including `anonymise` (account deletion) and `deleteBefore` (the cleanup), which both run inside `PrismaService.purge()`.
- `client` (the IP, and the user agent cut to 512 characters) is optional and only given for `auth.*` rows.
- `auth.signin`: `metadata: { method }` is `password`, `signup` or `google`. Refreshing a token or linking Google isn't a sign-in.
- `auth.signin_failed`: one row per wrong password, in its own transaction. An unknown email, or an account deleted during the check, gets one too (`actorId` null, `targetId` `'unknown'`), so the time taken doesn't tell; the typed email is never stored. Locked and rate-limited attempts write no row. Refused Google callbacks are only logged, at `warn`.
- `account.deleted` has no actor; its `targetId` is the deleted user's id.

---

## Background work (`modules/jobs`)

No Redis queue on the free tier (Upstash's 500K commands a month would be eaten by BullMQ's polling). Decided:

| Work | How it runs |
| --- | --- |
| Auto-submit at deadlines, window close | `DeadlineScheduler` (The clock) |
| Import jobs | `JobRunner` (`modules/jobs/jobRunner.ts`, step 4.4), see below. |
| Emails | Sent after the transaction commits, without the request waiting for them (`EmailService`, 3 retries after 1, 2 and 4 s for network errors, 5xx and 429; a final failure is logged with the user id and template, never the address or code, and goes to Sentry once it exists). Not critical-path. |
| Cleanups (expired tokens and codes, old history and audit rows) | `MaintenanceService` (`modules/maintenance`, step 6.5): on boot, then on activity, see below. |
| Nightly backup | GitHub Actions scheduled workflow at 02:00 UTC: `pg_dump` (Neon direct URL) → gzip → age-encrypt → B2 `gradify-backups/YYYY/MM/DD.sql.gz.age`, keep 30 days. Monthly restore drill into a Neon branch. |

**`MaintenanceService`** (step 6.5):
- **When:** on boot, then after the first request that passes the guards once 6 h have passed since the last run started (`ActivityInterceptor`, once the response is sent). There is no timer: the keep-awake ping keeps the process up all day, so a timer would wake Neon when nobody uses the app. Health checks, refused requests and sockets don't count as activity.
- **What**, one bounded `DELETE` each per run:
  - expired refresh tokens, email codes and password resets: 1,000 rows each;
  - ended sessions whose `endedAt` is older than the owner's plan allows (`resultHistoryMonths`): 20, because each takes its students, attempts, answers, events and stats with it. The exam and its published versions stay. Sessions that never ended aren't deleted;
  - audit rows older than 12 months: 1,000.
- Exports are streamed and never stored, so there is nothing to clean up.
- **Failure:** a failed step is logged and sent to Sentry, and the other steps still run. The next run then starts on activity at least 15 min later. On shutdown the current step finishes and no other starts.

**`JobRunner`** (implements `JobQueue`; step 4.4):
- **Queue and claim:** `import_jobs` is the queue. `wake()` (after a job is committed as `queued`, after a retry, and at the end of boot recovery) starts the claim loop unless it is running; a wake during the loop makes it claim once more before it stops. Each claim is `UPDATE import_jobs SET status='processing', attempts = attempts + 1, started_at = now(), stage = NULL, progress = 0 WHERE id = (SELECT id FROM import_jobs WHERE status='queued' ORDER BY created_at FOR UPDATE SKIP LOCKED LIMIT 1) RETURNING …`, so two instances never get the same job. Concurrency 1 (memory): one job runs, then the next is claimed. An empty claim ends the loop: **no polling**. A claim that fails (database unreachable) is logged and the jobs wait for the next wake or boot.
- **A run:** download the upload into a fresh temp dir (at most 20 MB), check its SHA-256 against `fileHash` (else the job fails with `IMPORT_FILE_INVALID`), read the OCR pages left this month (`LimitsService.remaining`), run the worker (`lib/importProcess.ts`, see Import and OCR pipeline). On the done line, one transaction sets `status=review`, `progress=100`, `pageCount`, `ocrPages`, `scannedPages`, `skippedPages`, `pageSizes` and `finishedAt`, stores the drafts (the untouched ones from before go, kept ones stay, see Review and approve) and consumes the OCR pages; then `import:done` and, after the commit, the import-finished email. On a failure the job is `failed` with its code, the latest partial line's drafts and the OCR pages it started (consumed in the same transaction), then `import:done` and the email. Every update is conditional on `status='processing'`, so a job deleted or changed meanwhile is left alone.
- **Progress:** each progress line is written to the job (`stage`, `progress`, `pageCount`, and `scannedPages` from the OCR lines seen so far, so the job page can show the OCR row) and then sent as `import:progress`; the write comes first so a page that refetches on the event reads the same state. Throttled per job: a new stage goes at once; the same stage at most every 500 ms (`IMPORT_PROGRESS_INTERVAL_MS`), keeping only the latest line, which is sent when the interval ends. A held line is dropped when the run ends. The done line's `scannedPages` replaces the running list.
- **Attempts and stuck jobs:** every claim adds 1 to `attempts`. Boot recovery (in the background, tried again after 15 s if it fails): a `processing` job whose `started_at` is more than 10 min old (`IMPORT_STUCK_AFTER_MS`) is requeued if `attempts < 2`, else marked `failed` with `IMPORT_FAILED` and `import:done` is sent. A younger `processing` job may belong to another instance during a deploy: one timer is armed for the moment the earliest one would be stuck, and recovery runs again then (a single timer, not polling). Then `wake()`.
- **Final write:** the transaction that moves a job to `review` or `failed` is tried up to 4 times, 1 s, 2 s and 4 s apart, because a busy pool (5 connections, 5 s wait) can refuse to start it. If the job to `failed` write still fails, the job stays `processing` and the running process arms the stuck-job timer (unless one is already armed, which is always due sooner) for `IMPORT_STUCK_AFTER_MS` from then, so recovery requeues or fails it without a restart.
- **Shutdown** (`beforeApplicationShutdown`): no new claims, timers cleared, the running child is killed (its process group) and the job goes back to `queued` with `attempts - 1`, so a deploy doesn't use up an attempt.
- **Retry:** once per job, marked by `retried_at` (Import and OCR pipeline › Upload); it resets `attempts` to 0 and keeps the approved, edited and removed drafts.

`JobRunner` and `DeadlineScheduler` sit behind interfaces (`JobQueue`, `Scheduler`) so BullMQ on a paid Redis can replace them when Gradify scales out.

## Email (`modules/email`)

Production uses the Resend HTTPS API (Render blocks SMTP). Development sends over SMTP to Mailpit in Docker, so no real email leaves the machine (inbox: `http://localhost:8025`). `EMAIL_TRANSPORT=smtp|resend` picks one. From `no-reply@<domain>` once a domain exists (Resend's onboarding domain before that). Templates in `apps/api/src/modules/email/templates/*.tsx` are React components rendered to static HTML with `react-dom/server` (inline styles, Style C light colours as values, since email clients ignore CSS variables). Each has a hand-written plain-text alternative. The `@react-email/*` component packages are deprecated, and `react-email` ships its CLI as runtime dependencies, too heavy for the image. The transports are `transports/smtp.transport.ts` (nodemailer) and `transports/resend.transport.ts` (`fetch`, no SDK). Tests swap in an in-memory transport through the `EMAIL_TRANSPORT` token:

| Template | Trigger |
| --- | --- |
| `verify-email` | Sign-up, resend. 6-digit code. Subject "`{code}` is your `{APP_NAME}` verification code". |
| `reset-password` | Forgot password. Link, 30 min. |
| `results-ready` | A scheduled session's window closed by itself (`window_closed`, also when boot recovery closes it late), `notifyResultsReady` (a switch in Settings › Notifications, on by default, read when sending; step 6.4). Not when the teacher ends the exam early, and not when no student started. Sent once, after the commit, best effort: a failure to send is logged and never fails or repeats the close, and a crash between the close and the send loses it. No counts or scores, because the last answers may still be in their grace. Subject "Your results are ready", "{examTitle} has closed. Open the results to see the scores and how each question went.", button **View results**, link `APP_URL/sessions/<sessionId>/results`. |
| `import-finished` | Import reached `review` or `failed` (the runner, and boot recovery of a stuck job), `notifyImportFinished` (a switch in Settings › Notifications, on by default, read when sending). Sent after the commit; a failure to send is logged, never fails the job. Ready: subject "Your questions are ready to review", "We found N questions in {fileName} for {examTitle}. Review them before they go into your exam.", button **Review questions**. Failed: subject "Your import didn’t finish", "We couldn’t finish reading {fileName} for {examTitle}." plus "We kept the N questions found before it stopped." when drafts were kept, button **Open the import**. Both link to `APP_URL/exams/<examId>/import/<jobId>`. |
| `usage-warning` | Postponed with the limits, not built. Planned: the first time a limit passes 80% in a period, `notifyUsage80`. |

## File storage (`lib/storage`)

- Buckets: `gradify-uploads` (imports, page images, avatars), `gradify-backups`. Both private, no public access. CORS on uploads allows `PUT` (with the `Content-Type` header) from `APP_ORIGIN` and `http://localhost:3000`, max age 1 h. `pnpm storage:cors` sets it (`apps/api/scripts/storage-cors.ts`): S3 `PutBucketCors` first, B2's native `b2_update_bucket` when that answers NotImplemented. It needs a key with `writeBuckets`, not the app's least-privilege key.
- Keys: `imports/<userId>/<jobId>/original.<ext>`, `imports/<userId>/<jobId>/pages/<n>.png`, `avatars/<userId>/<uuid>.webp`. Never user-supplied names in keys.
- Presigned PUT: 5 min, signed `Content-Type` and `Content-Length`. The API re-checks size and magic bytes after upload and deletes every version of anything that fails.
- `StorageService` (`storage.service.ts`): `presignPut`, `presignGet` (`{ attachmentName?, inline? }`), `head`, `download`, `upload(key, buffer, contentType)` (server-made files only: the page PNGs), `deleteAllVersions(key)`, `deletePrefixAllVersions(prefix)` (ListObjectVersions, then batched DeleteObjects with each VersionId). Without the `S3_*` values it answers 503 `STORAGE_UNAVAILABLE`. Integration tests swap in an in-memory fake that keeps versions (`test/support/fakeStorage.ts`).
- Downloads: presigned GET, 10 min, `Content-Disposition: attachment` for originals; `inline` only for the page PNGs the server rendered (step 4.5), so an `<img>` can show them.
- `storageBytes` usage updated on upload (step 4.1) and when the exam is deleted. Files that the lifecycle rule deletes stay in the counter, and `LimitsService.check` leaves them out by their job's age.

---

## Web client (`apps/web`)

- **Rendering:** public pages (`/`, legal pages) are static (SSG). Auth, teacher and student pages are client components inside server layouts; data comes from the API via TanStack Query. No server-side data fetching with user credentials in v1 (keeps auth in one place).
- **Route groups:** `(public)`, `(auth)`, `(teacher)` (`RequireTeacher`, split into `(shell)` with the app shell and `(focus)` for full-width screens), `(student)` (no shell, minimal JS). Routes are listed in DESIGN-NOTES §2.
- **Student bundle budget:** `/join`, `/exam/*` under 120 KB gzipped JS on first load (no charting, no shadcn components they don't use, `next/dynamic` for dialogs). Tested in CI with `@next/bundle-analyzer` output check. Works on slow 3G and cheap Android phones.
- **REST cache** (`lib/query/QueryProvider.tsx`): TanStack Query, on teacher pages only, with a new cache for each teacher. Data counts as fresh for 30 s, then is fetched again when a page opens or the tab gets focus, never on a timer. Requests the API refuses are not retried. Each feature keeps its hooks in `features/<name>/api.ts`; a change to an exam refreshes the exam list and the dashboard's numbers.
- **API client** (`lib/api.ts`): typed `fetch` wrapper, parses `{ error }`, throws `ApiError(code, message)`, refreshes once on 401. Response bodies are validated with the shared zod schemas in development only.
- **Socket client** (`lib/socket.ts`): one socket per tab, created after auth or join (`createSocket({ kind: 'teacher' })` or `{ kind: 'student', sessionId }`); the handshake reads the current token on every (re)connect; reconnection with backoff (max 10 s, ±50 %). `reconnectNow()` skips the backoff, at most once every 2 s. Refused handshakes: `TOKEN_EXPIRED` → one refresh, then reconnect; `RATE_LIMITED` and other refusals → retry every 10 s; `UNAUTHENTICATED` and `PARTICIPANT_REPLACED` (also the `participant:replaced` event) stop it for good and call `onFatal` (docs/SOCKET-EVENTS.md › Connecting). When the server closes the socket itself (`io server disconnect`), Socket.IO doesn't reconnect, so the client does after 1–2 s, or 10 s if it happened within the last minute. Exposes `emitWithAck(event, payload, timeoutMs = 8000)` (60 s for `session:end`, `SESSION_END_ACK_TIMEOUT_MS`), which resolves with the ack, refusals included, and rejects with `AckTimeoutError` when none comes.
  - **`useConnection`** (`lib/useConnection.ts`, step 3.7) tells a page whether its socket is connected and handles `server:restarting`. It calls `reconnectNow()` on the browser's `online` event, when the page becomes visible again and on **Retry now**, so a phone doesn't wait out the backoff.
  - **`ConnectionBanner`** (exam and live view) shows "Connection lost, reconnecting…" and **Retry now** after 3 s disconnected (DESIGN-NOTES errors · Offline). After `server:restarting` it shows a quiet "Reconnecting…" at once instead, and the exam header doesn't go to Offline, for at most 90 s (`RESTART_QUIET_MS`); then the normal banner and Offline take over. The live view shows the same quiet "Reconnecting…" while it is connected but its last `live:watch` failed, until the next one works (docs/SOCKET-EVENTS.md › Reconnect behaviour).
- **Exam feature** (`features/exam/`): `useAttempt` (load + the answers still queued on the device), `useAnswer` (local state + debounce + replay), `offlineQueue.ts` (IndexedDB via `idb-keyval`), `useServerClock`, `TimerPill`, `Navigator`, `monitoring/` (step 6.1: `useMonitoring`, listeners per level, event queue, full screen), `BlockingOverlay` (the modal behind the paused and full-screen overlays), `SubmitDialog` (loaded with the page, not on first use, so it opens offline), `useSubmit` (wait for the answers, then submit with the attempt's key, again on reconnect), `retry.ts` (automatic retries of the student's reads, below). The result screen is `features/done/` (`DoneScreen`). Keyboard: arrow keys move between options, `N`/`P` next/previous, `F` flag.
  - **Retries** (`features/exam/retry.ts`): only failures that may pass (no connection, 429, 5xx). Waits grow from 1 s to at most 30 s, up to half of each at random, on top of `Retry-After`. The exam's first load tries again 4 times (`LOAD_RETRIES`, about 15 s at most) before "We couldn’t load your exam"; the lobby keeps trying.
  - **Lobby** (`features/join/Lobby.tsx`): `session:started` moves to the exam without loading the attempt. On opening, on every reconnect and on `session:ended` the lobby asks for the attempt, in case it missed an event: with one it moves to the exam, `NOT_FOUND` keeps waiting (closed if the exam has ended), `EXAM_CLOSED` shows "This exam is closed" in the lobby.
- **Forms:** `react-hook-form` + `@hookform/resolvers/zod` using the shared schemas, so client and server validate identically.
- **Theme:** `next-themes`, storage key `gr-theme` (DESIGN-NOTES §9).
- **Sound:** `lib/sound.ts` preloads `one-minute.mp3` on the Start click (or the first tap or key after a refresh). The mute choice is kept in `localStorage` under `gr_mute`, so it holds for the device across exams.
- **Errors:** route `error.tsx` boundaries ("Something went wrong" + Reload), `not-found.tsx` (404 screen). Sentry on the web (`@sentry/browser`, `lib/sentry.ts`, started from `src/instrumentation-client.ts`) is downloaded only when `NEXT_PUBLIC_SENTRY_DSN` is set. It reports uncaught errors and the errors `error.tsx` catches, sends no user and no request data, and strips query strings and hash from every address (reset tokens travel there). No tracing.
- **Config:** `APP_NAME`, `APP_URL`, `NEXT_PUBLIC_SOCKET_URL`, `NEXT_PUBLIC_SENTRY_DSN` from `src/config.ts` (validated with zod at build).

## API module map (`apps/api/src/modules`)

| Module | Owns | Main routes |
| --- | --- | --- |
| `health` | Liveness | `GET /api/health` |
| `auth` | Sign up/in/out, tokens, Google, verification, reset | `/api/auth/*` |
| `users` | Profile, settings, notification prefs, avatar, deletion | `/api/users/me` |
| `exams` | Drafts, duplicate, delete, validation, versions | `/api/exams`, `/api/exams/:id` |
| `questions` | Question CRUD, reorder | `/api/exams/:id/questions` |
| `dashboard` | The dashboard's stat cards | `GET /api/dashboard/stats` |
| `imports` | Upload URLs, jobs, drafts, approve | `/api/imports/*` |
| `sessions` | Publish, run again (duplicate), the sessions list | `/api/exams/:id/publish`, `GET /api/sessions`, `POST /api/sessions/:id/duplicate` |
| `student` | Join, token, attempt read/start/submit/result | `/api/student/*` |
| `attempts` | Save, finalize, grading orchestration | (socket + student routes) |
| `live` | Teacher live view snapshot and commands (start, pause, resume, end, rejoin permission) | (socket) |
| `integrity` | Monitoring events, violation count, Strict auto-submit, multiple devices, flag summaries for the roster and results | (socket) |
| `results`, `analytics`, `exports` | Results pages and files | `/api/sessions/:id/results`, `/export.*` |
| `limits` | Plans, usage, meter | `GET /api/users/me/usage` |
| `audit` | Audit records | — |
| `email` | Templates and sending | — |
| `jobs` | Job runner | — |
| `maintenance` | Cleanups | — |

Each module folder holds `*.module.ts`, `*.controller.ts`, `*.service.ts`, `*.serializer.ts`, `*.service.spec.ts`. Integration tests are in `apps/api/test/integration/*.int-spec.ts`.

## Errors

Every REST error and every failed ack uses `{ code, message, details? }`. Codes are a string union in `packages/shared/src/errors.ts`; messages are safe to show. Unknown errors become `INTERNAL_ERROR` ("Something went wrong.") and are logged with the request id. The HTTP status of each code is in `apps/api/src/common/errors/appError.ts`. Framework errors are mapped to these codes and never show the framework's message; a body over 256 kB answers 413 with `VALIDATION_ERROR`. `details` of a `VALIDATION_ERROR` is a list of `{ path, message }` (at most 20).

Codes: `VALIDATION_ERROR`, `UNAUTHENTICATED`, `TOKEN_EXPIRED`, `FORBIDDEN`, `NOT_FOUND`, `RATE_LIMITED`, `INTERNAL_ERROR`, `EMAIL_TAKEN`, `INVALID_CREDENTIALS`, `ACCOUNT_LOCKED`, `EMAIL_NOT_VERIFIED`, `CODE_INVALID`, `CODE_EXPIRED`, `TOO_MANY_ATTEMPTS`, `REFRESH_TOKEN_REUSED`, `RESET_TOKEN_INVALID`, `EXAM_INVALID`, `EXAM_IN_USE`, `LIMIT_REACHED`, `CODE_NOT_FOUND`, `EXAM_NOT_OPEN`, `EXAM_CLOSED`, `LATE_JOIN_OFF`, `SESSION_FULL`, `NAME_TAKEN`, `PARTICIPANT_REPLACED`, `SESSION_PAUSED`, `DEADLINE_PASSED`, `ATTEMPT_SUBMITTED`, `ATTEMPT_IN_PROGRESS`, `QUESTION_NOT_IN_EXAM`, `RESPONSE_INVALID`, `INVALID_TRANSITION`, `NO_STUDENTS`, `NO_STUDENTS_CONNECTED`, `IMPORT_FILE_INVALID`, `IMPORT_FAILED`, `IMPORT_NOT_RETRYABLE`, `IMPORT_DRAFT_INVALID` (422), `IMPORT_NOT_IN_REVIEW` (409), `IMPORT_PAGE_UNAVAILABLE` (422), `IMPORT_NOTHING_APPROVED` (409), `STORAGE_UNAVAILABLE` (503, "File uploads aren’t available right now. Try again later.").

## Configuration (`apps/api/src/config/env.ts`)

`process.env` is read only here, validated with zod at boot; the process exits with a clear message if anything is missing. Every problem is listed at once, by variable name and never with its value. `NODE_ENV` has no default, so production checks can't be skipped by accident. Production refuses example or short secrets, the local database password, non-https origins and `EMAIL_TRANSPORT=smtp`, and requires the `S3_*` values. Outside production the API also loads `apps/api/.env`; variables already set win. `.env.example` documents every variable.

| Variable | Example / default | Notes |
| --- | --- | --- |
| `NODE_ENV` | `production` | |
| `PORT` | `10000` (Render sets it) | |
| `APP_NAME` | `Gradify` | Working name, one place (decided) |
| `APP_URL` / `APP_ORIGIN` | `https://gradiffy.vercel.app` | Join links, QR codes, links in emails, CORS, cookies |
| `TRUST_PROXY_HOPS` | `2` | Vercel + Render proxies, for REST. Sockets skip Vercel, so with `PROXY_SECRET` set they count one less (`devices.service.ts`) |
| `DATABASE_URL` | Neon pooled URL `?sslmode=require` | Runtime |
| `DIRECT_DATABASE_URL` | Neon direct URL | Migrations, backups |
| `REDIS_URL` | `rediss://…upstash.io:6379` | Optional; memory fallback |
| `JWT_SECRET` | 64+ random bytes | Teacher and student access tokens (different `typ`) |
| `ACCESS_TOKEN_TTL_SECONDS` | `900` | |
| `REFRESH_TOKEN_TTL_DAYS` | `30` | |
| `IP_HASH_SECRET` | 32+ random bytes | HMAC for `participants.ipHash` |
| `PROXY_SECRET` | 32+ random bytes | Same value on Render and Vercel. Required in production, off when unset. Proves a request came through the web app |
| `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET` | | |
| `S3_ENDPOINT`, `S3_REGION`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY`, `S3_BUCKET_UPLOADS` | | Backblaze B2 through its S3-compatible API. Least-privilege key, uploads bucket only. May be blank in development |
| `EMAIL_TRANSPORT` | `resend` (`smtp` in development) | `smtp` sends to Mailpit; production must use `resend` |
| `SMTP_HOST`, `SMTP_PORT` | `localhost`, `1025` | Only when `EMAIL_TRANSPORT=smtp` |
| `RESEND_API_KEY` | | Only when `EMAIL_TRANSPORT=resend` |
| `EMAIL_FROM` | | Sender address |
| `SENTRY_DSN` | | Off when unset |
| `IMPORT_PYTHON_BIN` | `/opt/venv/bin/python` | Set in the Docker image. In local dev, an absolute path to the worker venv's python (`workers/import/.venv/bin/python`, on Windows `workers/import/.venv/Scripts/python.exe`) |
| `IMPORT_MAX_MEMORY_KB` | `300000` | |
| `LOG_LEVEL` | `info` | |
| `RENDER_GIT_COMMIT` | `dev` when unset | Set by Render. The `release` in health answers and logs |

Web (`apps/web`, Vercel): `API_ORIGIN` (server-only, used by `rewrites()`), `PROXY_SECRET` (server-only, used by `middleware.ts`; required in a production build unless `API_ORIGIN` is local), `NEXT_PUBLIC_SOCKET_URL`, `NEXT_PUBLIC_APP_URL`, `NEXT_PUBLIC_APP_NAME`, `NEXT_PUBLIC_SENTRY_DSN`.

---

## Operations: health, logs, errors, shutdown

- **Health:** `GET /api/health` answers `200 { ok: true, release, uptimeSec, db: 'up'|'down'|'unknown' }` from **in-process state only** (`db` is the result of the last readiness check). It never queries Postgres, so the keep-awake ping and Render's health check don't keep Neon awake. `GET /api/health/ready` (not pinged on a schedule) runs `SELECT 1`, answers 503 with `db: 'down'` when that fails, and is used by the deploy workflow once after a deploy. During shutdown both answer 503.
- **Logs:** `nestjs-pino`, JSON in production, pretty in dev. Every line has `service`, `env`, `release` (`RENDER_GIT_COMMIT`), `reqId`. `Authorization`, `Cookie`, `Set-Cookie`, `password`, `token`, `code` and `response` (student answers) fields are redacted, down to three levels of nesting. System error codes are logged as `errorCode`, because `code` is redacted. Request lines hold the method, path and status, never headers, IP addresses or query strings; health checks are not logged. A well-formed incoming `X-Request-Id` is kept, any other is replaced. Student names are not logged; participant ids are.
- **Errors:** Sentry (`@sentry/nestjs`, `lib/sentry.ts`), off without `SENTRY_DSN`, started in `main.ts` before Nest. No tracing. Reports 5xx (from `AllExceptionsFilter`; 4xx never), unhandled rejections and uncaught exceptions (flushed for up to 2 s before the exit), and later socket `INTERNAL_ERROR` and job failures through the same `reportError`. Collects no request or user data (`dataCollection`, Sentry 11's replacement for `sendDefaultPii: false`); events are scrubbed to method, route template and user/participant id, with secret fields redacted at any depth (see SECURITY.md, Privacy).
- **Process:** unhandled rejection → logged, keep running; uncaught exception → log fatal, exit 1, Render restarts. Boot recovery (The clock) makes a restart safe mid-exam.
- **Graceful shutdown** on SIGTERM: health → 503; stop the scheduler (`beforeApplicationShutdown`) and job runner (an in-flight import is marked `queued` again); in `RealtimeGateway.beforeApplicationShutdown`, emit `server:restarting`, drop new socket events without an ack (clients keep them and send them again after reconnecting), let the handlers and device checks already running finish, broadcast and ack (at most 3 s; the waiting device checks are dropped), close each connection so its last packets are sent (at most 1 s; `io.close()` alone would drop them), then close Socket.IO and HTTP; disconnect Prisma; flush Sentry (2 s) and logs; exit. Hard stop after 10 s (Render waits 30 s). The scheduler and the gateway are in different modules and nothing depends on which stops first. Clients see a transport close, so they reconnect by themselves.
- **Deploys:** until milestone 7, Render (`apps/api/render.yaml`) and Vercel each deploy on every push to `main`; setting them up is in README, Deploy checklist. `render.yaml` lists every variable without a value, and a unit test compares it with `config/env.ts`. From milestone 7, GitHub Actions on `main`: CI green → Render deploy hook → wait for `/api/health` with the new `release` → `/api/health/ready` → Vercel deploys the web app from the same commit. Never deploy while a session is `running` (the workflow checks `GET /api/internal/active-sessions` with a deploy token and waits or fails). A full step-by-step `docs/DEPLOY.md` is written in milestone 7.
- **Docker image** (`apps/api/Dockerfile`, built from the repo root; `.dockerignore` keeps `.env` files out): base `node:22-trixie-slim`, not bookworm, because the worker needs Python ≥ 3.12 (trixie ships Python 3.13 and Tesseract 5.5; decided in step 4.4). Three stages: `python` builds the worker venv at `/opt/venv` (`pip install ./workers/import`, pinned wheels, no compiler), uninstalls pymupdf's declared extras that the worker never imports (onnxruntime, numpy, pymupdf4llm and their dependencies, about 200 MB), smoke-tests `python -I -m gradify_import --help`, then removes pip; `build` runs the pnpm install, Prisma generate, the API build and `pnpm deploy` of the API only; the runtime stage adds `python3 tesseract-ocr tesseract-ocr-eng` (`prlimit` comes with util-linux in the base), copies the venv and the API, sets `IMPORT_PYTHON_BIN=/opt/venv/bin/python` and smoke-tests the worker again. Runs as user `app`, who can't write to the code or the venv; `CMD ["node", "--enable-source-maps", "dist/main.js"]`, started directly so that Node receives SIGTERM. Image target < 400 MB compressed (`docker images`, CONTENT SIZE); about 770 MB unpacked, most of it `node_modules` — < 700 MB unpacked is a goal for later.

## Testing

| Layer | Covers | Tools |
| --- | --- | --- |
| Unit (web) | Config, security headers, colour tokens against DESIGN-NOTES and their contrast, components with keyboard and axe checks | Vitest, Testing Library, jsdom |
| Unit (shared + api) | Grading and normalization, shuffle reproducibility, `validateExam`, `effectiveState`, deadline maths incl. pause/resume, limits, serializers (no answer-key fields), name normalization | Vitest (shared), Jest (NestJS) |
| Integration (api) | Every REST route against real Postgres (Testcontainers) with ownership checks (teacher A can't touch teacher B's anything, student X can't read student Y), publish → join → save → submit → results, idempotent submit races (20 parallel submits → one result), grading against the frozen version, stale `clientSeq`, saves after deadline, pause/resume deadlines, auto-submit with no browser (deadline timer), boot recovery auto-submit, a restart that loses nothing (`restart.int-spec.ts`), the scheduled window close, the sweeper stopping when nothing is open, monitoring per level, violations counted once, Strict auto-submit, device rules and a flag reaching the teacher within a second (`integrity.int-spec.ts`) | Jest + Testcontainers + supertest + socket.io-client. One Postgres per run; each test file gets its own migrated database (`createTestDatabase()`) |
| Import accuracy | 50+ real papers (start with the lecturers' own) with expected drafts; accuracy tracked per run | pytest golden files |
| End-to-end | Teacher sign-up → build → publish; student join on a 390 px viewport → answer → refresh mid-exam → go offline and back → auto-submit at zero (`student-flow.spec.ts`, WebKit 390 px, a real 2-minute limit); two phones with different question and option orders, the same after a refresh, and equal scores for equal answers (`shuffle.spec.ts`, WebKit 390 px); answers given offline, in a tab closed while offline and submitted while offline all reach the server (`offline.spec.ts`, WebKit 390 px; read back from the API, or counted in the score); a pause missed while offline doesn't submit the exam when the phone's timer reaches zero (`offline.spec.ts`, a real 1-minute limit); live start/pause/end, cancelling an unused lobby, and moving to another device with late joining off (`live.spec.ts`); import upload, processing and review (`import-*.spec.ts`; the e2e stack has no B2 or worker, so the import API and the page pictures are answered by `page.route`, while the exam and the builder are real). CI retries a failed test once | Playwright (Chromium + WebKit mobile) |
| Load | 150 students joining one live session within 60 s, autosave bursts every 2 s, all submitting at once; must hold p95 ack < 1 s inside 512 MB | k6 (websocket + http) against a staging Render service |
| Security | Authorization matrix per endpoint, Semgrep, `pnpm audit`, OWASP ZAP baseline on staging | See SECURITY.md |
| Accessibility | axe-core on student pages and main teacher pages, keyboard-only exam run | @axe-core/playwright |

Coverage gate on `packages/shared/src/{grading,exam,session}` and `apps/api/src/modules/{attempts,student,sessions,grading}`: 95% lines, 85% branches. CI runs lint, typecheck, unit, integration, the e2e smoke set and the bundle-size check on every PR.

## Scaling path (after the free launch)

1. Move the API to a paid instance (Render Starter or a $5–20 VPS) → no cold starts, more memory; Vercel Pro before charging.
2. Paid Redis → BullMQ for imports, `@socket.io/redis-adapter`, 2+ API instances behind sticky sessions.
3. Split the import worker into its own service with ClamAV scanning.
4. Neon Launch plan (always-on compute, 7-day PITR).
5. Optional cloud OCR (Google Document AI) behind the same worker interface for better accuracy.
