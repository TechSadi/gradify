# Socket.IO events

Every real-time event in Gradify. Event names, payload schemas and types live in `packages/shared/src/events.ts` (`ClientToServerEvents`, `ServerToClientEvents`, `clientEventSchemas`); the realtime entity types (`RosterRow`, `SessionCounts`, `StudentSessionInfo`, `ImportProgress`) live in `packages/shared/src/types/realtime.ts`. Update this file in the same change as those files. How the gateway works is in `docs/ARCHITECTURE.md` › Request flow: Socket.IO.

What goes over sockets and what doesn't:

- **Sockets:** live lobby and board, session start/pause/resume/end, the student's autosave, clock sync, monitoring events, teacher import progress.
- **REST:** everything requested once, plus the two actions that must work even when WebSockets are blocked: **join** (`POST /api/student/join`) and **submit** (`POST /api/student/attempt/submit`). Socket.IO also falls back to HTTP long-polling, so autosave keeps working behind strict school proxies.
- The server never sends per-second ticks. Clients draw countdowns from `deadlineAt`/`endsAt` + `serverNow`.

## Connecting

```ts
io(NEXT_PUBLIC_SOCKET_URL, {
  auth: (cb) => cb({ token: getAccessToken() }),   // teacher or student access token
  transports: ['websocket', 'polling'],
  reconnectionDelayMax: 10_000,
});
```

In development `NEXT_PUBLIC_SOCKET_URL` is `http://localhost:4000`. In production the browser connects straight to the Render API origin, because Vercel can't proxy WebSockets; the token in the handshake is the only credential (no cookie), and Socket.IO's CORS allows only `APP_ORIGIN`.

The `io.use()` middleware (`apps/api/src/realtime/socketAuth.ts`) verifies the JWT and sets `socket.data`:

| Token `typ` | `socket.data` | Private rooms joined on connect |
| --- | --- | --- |
| `teacher` | `{ kind: 'teacher', userId }` | `teacher:<userId>` |
| `student` | `{ kind: 'student', participantId, sessionId }` | `participant:<participantId>`, `session:<sessionId>:students` |

A teacher token is refused like on every teacher route: the user must exist, the token's `sv` must match and the email must be verified. A student token is refused if its participant was replaced (other-device rejoin) or its session has ended more than 24 h ago. A rejected handshake reaches the client's `connect_error` with `err.data = { code, message }`:

| Code | Meaning | What the web client does |
| --- | --- | --- |
| `UNAUTHENTICATED` | No token, bad signature, unknown user/participant, wrong `typ` | Stops reconnecting. Teacher: sign out. Student: back to `/join` with "Your exam link has expired. Join again with the code." |
| `TOKEN_EXPIRED` | Access token expired | Refresh once (`/api/auth/refresh` or `/api/student/sessions/:id/token`) and reconnect. Expired again right after → as `UNAUTHENTICATED`. If the refresh can't reach the API (network, 5xx, 429), try again in 10 s |
| `EMAIL_NOT_VERIFIED` | Teacher whose email isn't verified | Nothing special: tries again in 10 s, as for `INTERNAL_ERROR`. Teacher pages already send unverified teachers to `/verify-email` (`RequireTeacher`), so their pages open no socket |
| `PARTICIPANT_REPLACED` | The teacher let this student continue on another device | Show "You continued on another device. This tab is closed." and stop reconnecting |
| `RATE_LIMITED` | Too many open sockets (teacher 10, student 3) | Show the connection as having trouble and try again every 10 s (`SOCKET_RETRY_DELAY_MS`); closing other tabs fixes it |
| `INTERNAL_ERROR` | Unexpected failure during the handshake (the real error is only logged) | Try again in 10 s |

Socket.IO doesn't reconnect by itself after the server refuses a handshake, so `apps/web/src/lib/socket.ts` schedules those retries itself; transport errors (no `code`) keep Socket.IO's own backoff. The token is read again on every (re)connect, so a refreshed token is used straight away.

The server also closes sockets that are already open: a teacher's when their sessions end (`SocketHub.disconnectTeacher`, after the commit of "Sign out of all devices", a password change or reset, Google taking over an unverified account, or account deletion), a replaced student's (`participant:replaced`, below), and in Strict monitoring a student's older connections (`SocketHub.replaceOlderSockets`, same event). From then on the teacher's old token is refused with `UNAUTHENTICATED`. Socket.IO reports `io server disconnect` and doesn't reconnect by itself, so the client does, after 1–2 s (`SERVER_CLOSE_WAIT_MS` plus up to as much again at random), or after 10 s when it was closed less than a minute before:

- **Teacher:** never sends the old token again. If the tab has a new one by then (it changed the password), it connects with that; otherwise it refreshes first. Refresh refused → sign out. API unreachable → try again in 10 s.
- **Student:** connects again with its token. After `participant:replaced` the client has already stopped for good.

A message over 64 KB (`MAX_SOCKET_PAYLOAD_BYTES`, Socket.IO's `maxHttpBufferSize`) closes the connection. The largest valid client payload (`answer:save` with a 500-character blank answer) is under 2 KB.

## Acks

**Rules for every client → server event:** the handler wrapper (`apps/api/src/realtime/handler.ts`) applies the event's rate limit, validates the payload with its schema from `clientEventSchemas`, refuses the wrong kind of identity, and only then runs the handler, which checks permissions before doing anything. Every acknowledged event answers:

```ts
{ ok: true, data }                        // data per event, below
{ ok: false, error: { code, message, details? } }
```

Codes every event can return: `VALIDATION_ERROR` (message names the first problem as `path: message`, e.g. "attemptId: Invalid UUID"), `RATE_LIMITED`, `INTERNAL_ERROR` ("Something went wrong.", the real error is only logged), `FORBIDDEN` (wrong kind of identity for this event, e.g. a student sending a teacher command). Handlers add their own codes. Payloads are strict: unknown fields are rejected. Ids are UUIDs. Every time in a payload or an ack (`serverNow`, `endsAt`, `deadlineAt`, `joinedAt`, `savedAt`…) is a number: epoch milliseconds. One exception: `StudentSessionInfo = { sessionId, joinCode, mode, state, examTitle, teacherName, questionCount, timeLimitSec, opensAt, closesAt, instructions, monitoring }` is also the REST answer of the student lookup and join (`docs/ARCHITECTURE.md` › Student access), so its `opensAt` and `closesAt` are ISO strings (or null).

"Owner" means the teacher who owns the session (`exam_sessions.ownerId = socket.data.userId`), checked from the database on every command, never from client data. "This participant" means `socket.data.participantId`, and the attempt must belong to it. A session or attempt that isn't yours answers `NOT_FOUND`, never `FORBIDDEN`, so ids can't be probed.

Clients wait up to 8 s for an ack (`emitWithAck` timeout, `SOCKET_ACK_TIMEOUT_MS`), and up to 60 s for `session:end` (`SESSION_END_ACK_TIMEOUT_MS`), which submits every open attempt before it answers. A refusal resolves like any ack (`{ ok: false, error }`); no ack in time rejects with `AckTimeoutError` (a `NetworkError`, in `apps/web/src/lib/socket.ts`). On timeout, `answer:save` stays in the offline queue and is sent again: after 2 s while the socket is up, otherwise after the reconnect. `attempt:watch` is also sent again after 2 s, and a `live:watch` that fails (a timeout or a refusal other than `NOT_FOUND`) after 2, 4, 8 and then every 10 s while connected. `integrity:event` is queued on the device too (in `localStorage`, step 6.1) and sent again after 2 s while the socket is up, otherwise at once after the reconnect. Commands show "That didn't go through. Try again."

While the server shuts down (after `server:restarting`) a new event is dropped without an ack, never refused, so the client treats it like a timeout or a lost connection and sends it again to the next instance (step 3.5).

## Events: live classroom (teacher)

| Event | Direction | Payload | Who may send it | Response |
| --- | --- | --- | --- | --- |
| `live:watch` | client → server | `{ sessionId }` | Owner | Checks ownership, then joins `session:<id>:teacher` before reading the snapshot, so no change falls between the snapshot and the first `roster:update`. The snapshot comes only from this ack (there is no REST route for it). Ack data: `{ session: LiveSession, counts: SessionCounts, roster: RosterRow[], serverNow }`. `LiveSession = { id, examTitle, mode, state, joinCode, joinUrl, questionCount, timeLimitSec, startedAt, endsAt, pausedAt, opensAt, closesAt, maxStudents, settings }`. Errors: `NOT_FOUND` (missing or not yours) |
| `live:unwatch` | client → server | `{ sessionId }` | Owner (checked again). Errors: `NOT_FOUND` | Leaves the room. Ack data: `{}` |
| `session:start` | client → server | `{ sessionId }` | Owner, live mode, state `lobby`. Errors: `INVALID_TRANSITION`, `NO_STUDENTS` (nobody has joined), `NO_STUDENTS_CONNECTED` (all who joined have gone) | Sets `startedAt`, `endsAt`; creates attempts for every participant present (connected), all with `deadlineAt = endsAt`, in the same transaction; state `running`. A second start acks `INVALID_TRANSITION` and changes nothing. Ack data: `{ endsAt, serverNow }`. Then `session:started` to both rooms |
| `session:pause` | client → server | `{ sessionId }` | Owner, live, `running`, before `endsAt`. Errors: `INVALID_TRANSITION` | State `paused`, `pausedAt = now`. Ack data: `{}`. Then `session:paused` to both rooms |
| `session:resume` | client → server | `{ sessionId }` | Owner, live, `paused`. Errors: `INVALID_TRANSITION` | Shifts `endsAt` and every open attempt's `deadlineAt` by the paused time, adds the pause to every open attempt's `pausedMs` (so `durationSec` leaves it out) and re-arms their timers. Ack data: `{ endsAt, serverNow }`. Then `session:resumed` to both rooms |
| `session:end` | client → server | `{ sessionId }` | Owner, any mode, state not `ended`. Errors: `INVALID_TRANSITION` (already ended; the client takes it as done and watches again) | Finalizes every open attempt (`teacher_ended`), 3 at a time, then state `ended`, join code released. Ack data: `{ submitted: number }`: only the attempts this end submitted. Then `session:ended` to both rooms. If one attempt can't be submitted the end fails (`INTERNAL_ERROR`), the session goes on and the teacher can try again. In state `lobby` it cancels the session (**Cancel session**), with nothing to submit |
| `participant:allow-rejoin` | client → server | `{ sessionId, participantId }` | Owner, any mode, any state but `ended`. Errors: `NOT_FOUND` (session missing or not yours, or the participant isn't in it), `INVALID_TRANSITION` (session ended) | Sets `rejoinAllowedUntil = now + 10 min`, audited `participant.rejoin_allowed`. Ack data: `{ until }`. The next join with the same name inside the window rebinds the participant to the new device and sends `participant:replaced` to the old one. The window then closes; it also closes when the student joins again from the device they had. While it is open, the code lookup works for this session even with late joining off or the session full |
| `roster:update` | server → `session:<id>:teacher` | `{ sessionId, counts: SessionCounts, rows: RosterRow[] }`. `rows` holds only rows that changed since the last update. `SessionCounts = { joined, waiting, answering, submitted, disconnected, flagged }`. `RosterRow = { participantId, name, joinedAt, submittedAt: number \| null, status: 'waiting'\|'answering'\|'submitted'\|'disconnected', answered, total, score: number \| null, flagCount, lastFlag: { type, at } \| null, noFullscreen }`. `flagCount` is the violations plus the `multiple_devices` rows; `lastFlag` is the latest of those (`PARTICIPANT_FLAG_TYPES`), never a blocked action; `noFullscreen` (the browser has no full screen, Strict) is not a flag | Server only. Batched: at most once per second per session (`ROSTER_BATCH_MS`); see Roster and presence below | n/a. `score` and `submittedAt` (epoch ms) are null until submitted; the live view doesn't show the score but Results does |
| `roster:removed` | server → `session:<id>:teacher` | `{ sessionId, participantId }` | Server only. A participant who joined the lobby but left before Start for more than 2 min (live). Not built yet (left for a later step) | n/a |

### Roster and presence

**Counts** (`SessionCounts`): `joined` is every participant row of the session (disconnected students included); `waiting`, `answering`, `submitted` and `disconnected` count rows by their `status`; `flagged` counts rows with `flagCount > 0` (a violation or another device).

**Status** of a row, in this order: `submitted` if the attempt is submitted; `disconnected` if the participant isn't present; `answering` if their attempt is `in_progress`; otherwise `waiting`.

**Presence** (`apps/api/src/realtime/presence.ts`, in memory): a participant is present while one of their sockets is open and for 10 s (`PRESENCE_GRACE_MS`) after the last one closes, so a reload or a short drop doesn't flash "Disconnected". A REST join (`POST /api/student/join`) also counts as being seen, so a student who has just joined shows `waiting` before their socket opens. `participants.lastSeenAt` is written every 30 s (`PRESENCE_PERSIST_MS`), only while someone is connected, and when a grace period runs out.

**What queues a roster change:** a REST join (a same-device rejoin too), any student socket connecting, a presence change (grace ran out, or a disconnected student came back), an attempt created (Start or a late join), an answer save that changed something, a finalize that submitted an attempt (student, time, teacher's end or violations), and a monitoring event that was stored or counted (`multiple_devices` too; not a merged one).

**Batching** (`apps/api/src/realtime/rosterBatcher.ts`): the first change after at least 1 s of quiet goes out after about 50 ms; later ones wait for the last flush + 1 s. Each `roster:update` carries the fresh `counts` and only the rows that changed. In a live lobby the same flush feeds `lobby:count`. If the roster can't be loaded, the changes are kept and sent 5 s later (`ROSTER_RETRY_MS`), or with the session's next change.

## Events: session lifecycle (to students and teacher)

| Event | Direction | Payload | Who may send it | Response |
| --- | --- | --- | --- | --- |
| `session:started` | server → both rooms | `{ sessionId, endsAt, serverNow }` | Server only | Students in the lobby go to `/exam/[code]` at a random moment within 1 s, without loading the attempt first: the exam page does. The lobby asks `GET /api/student/attempt` on opening, on every reconnect and on `session:ended`, so a student who missed the event still moves. Teacher: Running state |
| `session:paused` | server → both rooms | `{ sessionId, pausedAt, serverNow }` | Server only | Students: freeze timer, block input, show "Paused by your teacher". Saves and the student's submit are refused with `SESSION_PAUSED` until resume (an attempt already submitted still answers its result) |
| `session:resumed` | server → both rooms | `{ sessionId, endsAt, serverNow }` | Server only | Students: new deadline = `endsAt` (live). Unfreeze, then resend the answers kept while paused |
| `session:ended` | server → both rooms | `{ sessionId, reason: 'teacher'\|'time'\|'window_closed', serverNow }` | Server only. Sent by `session:end` (`teacher`), the live end timer (`time`) and the scheduled window close (`window_closed`, at `closesAt`) | Students in the exam: with `teacher` or `time` their attempt is already finalized; go to `/exam/[code]/done`, which loads the score. With `window_closed` it isn't yet (saves count until the grace ends), so they stay: their own timer submits, or `attempt:submitted` moves them on. Students on the Start screen: "This exam is closed", whatever the reason. Students in the lobby: ask for their attempt once more, then the exam if there is one, else "This exam is closed". Teacher: banner "Exam ended" with a link to results |
| `lobby:count` | server → `session:<id>:students` | `{ sessionId, waiting }` | Server only. Live sessions in state `lobby` only (never scheduled). Sent after a roster change, at most once every 2 s (`LOBBY_COUNT_INTERVAL_MS`); a change inside the 2 s gets one trailing emit with the latest value. `waiting` is `SessionCounts.waiting` (connected students who haven't started) | Waiting room shows "38 students waiting" once the first count arrives |
| `server:restarting` | server → all sockets | `{}` | Server only, on graceful shutdown (`RealtimeGateway.beforeApplicationShutdown`, before Socket.IO closes). From then on new events are dropped without an ack, and handlers already running finish and ack (at most 3 s) | The exam and the live view show a quiet "Reconnecting…" at once, and the exam header doesn't go to Offline, until the next connection or for at most 90 s, because Render may take ~1 min to come back. After that it is an ordinary drop (step 3.7, `apps/web/src/lib/useConnection.ts`) |

## Events: taking the exam (student)

| Event | Direction | Payload | Who may send it | Response |
| --- | --- | --- | --- | --- |
| `attempt:watch` | client → server | `{ attemptId }` | This participant's attempt. Errors: `NOT_FOUND` (missing or not this participant's), `FORBIDDEN` (teacher socket) | Ack data: `{ status, deadlineAt, serverNow, sessionState, pausedAt: number | null }` (`sessionState` worked out at `serverNow`; `pausedAt` is the session's, set while a live exam is paused). Sent on every (re)connect so the client resyncs the clock and learns if the attempt was finalized while offline. An attempt past `deadlineAt + graceSec` is finalized first (lazy enforcement), so it answers `submitted`. The server then compares the student's open sockets (Server-detected monitoring, below) without delaying the ack |
| `answer:save` | client → server | `{ attemptId, questionId, response, clientSeq, timeSpentMs }`. `response` is `{ optionId }` (MCQ), `{ value: boolean }` (TF) or `{ text }` (blank, trimmed, 0–500 chars; empty clears and is stored as `{ text: '' }`). `clientSeq` positive int, increasing per tab (each tab keeps its own counter, so two tabs can send overlapping numbers). `timeSpentMs` 0–3,600,000, time on this question since the last save | This participant, attempt `in_progress`. Checked in this order: `NOT_FOUND` (missing or not this participant's), `ATTEMPT_SUBMITTED` (finalized; client goes to the result screen), `SESSION_PAUSED`, `DEADLINE_PASSED` (after `deadlineAt + graceSec`; the attempt is finalized first, then the save is still refused), `QUESTION_NOT_IN_EXAM` (not in the attempt's version), `RESPONSE_INVALID` (shape doesn't match the type, or option id not in the question). `FORBIDDEN` for a teacher socket | Conditional upsert (only if `clientSeq` is newer, and only while the attempt is still `in_progress`; `timeSpentMs` adds up). Ack data, always all three: `{ savedAt, clientSeq, stale: boolean }`. `stale: true` means a save with an equal or higher `clientSeq` already exists: `savedAt` and `clientSeq` are the stored row's. If the stored `clientSeq` equals the one sent (a replay of a save the server already has), the client drops it. If it is higher (another tab saved later), this tab's latest edit wins: the client moves its counter above the stored one and sends the change again. Every ack also moves the counter up to the stored `clientSeq`. A finalize that lands between the checks and the upsert answers `ATTEMPT_SUBMITTED`, never `stale`. Teacher room gets a batched `roster:update` with the new `answered` count |
| `clock:ping` | client → server | `{ clientSentAt }` | Any socket | Ack data: `{ serverNow }`. Client keeps the median offset of the last 3 pings. Sent on connect and every 60 s |
| `integrity:event` | client → server | `{ attemptId, type, at, durationMs? }`. `type` ∈ `tab_hidden`, `window_blur`, `fullscreen_exit`, `fullscreen_unsupported`, `copy_blocked`, `paste_blocked`, `context_menu_blocked`. `at` is client epoch ms, when the student left or tried (the server also stamps its own time on arrival; reports show server time). `durationMs` 0–86,400,000, once they are back: sent when they leave without it, then again with the same `type` and `at` | This participant, attempt `in_progress`. Checked in this order: `NOT_FOUND` (missing or not this participant's), `ATTEMPT_SUBMITTED` (whatever the level). Then ack `{ ignored: true }`, with nothing stored or counted, when monitoring is `off`, for `fullscreen_exit` and `fullscreen_unsupported` outside Strict, while the session is paused, and from `deadlineAt` on (no grace). `FORBIDDEN` for a teacher socket | Stored in `integrity_events`. The same type with a client `at` less than 1 s apart (`INTEGRITY_MERGE_MS`) is the same event: not counted again, and the longer `durationMs` is kept. `fullscreen_unsupported` is stored once per attempt. `tab_hidden`, `window_blur` and `fullscreen_exit` raise `violationCount`. Ack data: `{ violationCount, autoSubmitted: boolean }`. If Strict with `strictAutoSubmitAfter` reached: attempt finalized with `violations`, then `attempt:submitted`; `autoSubmitted` is `false` if the attempt was submitted for another reason first. Teacher room gets `roster:update` with the flag |
| `attempt:submitted` | server → `participant:<id>` | `attemptResultSchema`: `{ attemptId, reason: 'student'\|'time_up'\|'teacher_ended'\|'window_closed'\|'violations', score, maxScore, percent }`, the same body as the submit response and `GET /api/student/attempt/result` | Server only. Sent once, when a finalize actually submits the attempt (not on idempotent repeats), so every open tab of the student moves to the result screen; a tab that was offline learns it from `attempt:watch` on reconnect | n/a. Result screen shows score only (decided). `time_up` shows the "Time's up" variant, `violations` the "Your exam was submitted" variant |
| `participant:replaced` | server → `participant:<id>` | `{}` | Server only. Sent by `SocketHub.replaceParticipant` when a join rebinds the participant to another device (teacher allowed it), right after the rebind commits and before the join responds; then those sockets are disconnected. Also Strict monitoring's one-connection rule (`SocketHub.replaceOlderSockets`, step 6.1): sent only to the sockets that connected before the newest one, then those are disconnected. Their token stays valid there, so a reload of the old tab connects again and closes the other | n/a. Client stops reconnecting and shows the closed-tab message |

**Server-detected monitoring** (step 6.1, `modules/integrity/devices.service.ts`): while the attempt is in progress and monitoring isn't Off, the server compares the participant's open sockets when one connects and on `attempt:watch`, and logs `multiple_devices` itself (no client event; a flag for the teacher, never a violation). Two user agents are logged at once. Two IPs with the same user agent are logged only if both sockets are still open after 60 s, because one phone changing network looks the same. Each pair is logged once per attempt, and nothing is logged while the session is paused. In Strict every older socket, whatever its device, gets `participant:replaced` and is disconnected, so an IP-only difference isn't logged there. The rules are in `docs/ARCHITECTURE.md` › Monitoring.

## Events: teacher's sessions list

| Event | Direction | Payload | Who may send it | Response |
| --- | --- | --- | --- | --- |
| `sessions:changed` | server → `teacher:<userId>` (the session's owner) | `{ sessionId }` | Server only, after the commit. Sent by publish (`PublishService`), Run again (`SessionsService.duplicate`), `session:start`, `session:pause`, `session:resume`, `session:end`, the live end timer and the scheduled window close (`SessionCommandsService.closeWindow`), these six through `SessionCommandsService.broadcast`. Carries no session data: the client reads it from `GET /api/sessions` | The Sessions page and the dashboard refetch the sessions list (and the dashboard's stat cards), so a session moves between Live now, Upcoming and Past and the LIVE NOW banners follow without a reload. A scheduled window that opens is marked by no write, so the client also sets one timeout at the next `opensAt`, `closesAt` or `endsAt` still ahead (`nextBoundary`); there is no polling. Decided in step 3.4 |

## Results page (teacher, steps 5.1 and 5.2)

No new events. While its session hasn't ended (`state !== 'ended'`), `/sessions/[sessionId]/results` (`useResultsLiveUpdates`) opens a teacher socket and sends `live:watch { sessionId }` on every connect, only to join `session:<id>:teacher`; it ignores the ack's snapshot and the roster rows. It refetches `GET /api/sessions/:id/results` when a `roster:update` carries a different `counts.submitted` or `counts.joined` from the results on screen, or a row whose `flagCount` or `noFullscreen` differs from the last one seen (the submissions page, step 5.3, shows joins and both of these), on `session:ended`, and after a reconnect (an update may have been missed). Every other change of the roster (progress alone, presence) is ignored. The Students tab (`GET /api/sessions/:id/students`) and the Across sessions table (`GET /api/sessions/:id/trends`, step 5.2) use query keys under the same `['results', sessionId]` prefix, so the same refetch covers them; the students list is fetched only while its tab is open (an inactive query is marked stale and refetched when the tab opens). Once the results say the session has ended it sends `live:unwatch` and closes the socket (also on leaving the page), and opens none for an ended session. No polling.

## Events: teacher import progress

| Event | Direction | Payload | Who may send it | Response |
| --- | --- | --- | --- | --- |
| `import:progress` | server → `teacher:<userId>` | `{ jobId, examId, stage: 'reading'\|'ocr'\|'finding_questions'\|'matching_key', progress: 0–100, page?: number, pageCount?: number }` | Server only (`JobRunner`), after the progress is written to the job. A new stage is sent at once; the same stage at most every 500 ms per job (`IMPORT_PROGRESS_INTERVAL_MS`), keeping only the latest line | Processing screen updates its step list and bar ("Reading scanned pages (OCR)"); an `ocr` event also shows the OCR row |
| `import:done` | server → `teacher:<userId>` | `{ jobId, examId, status: 'review'\|'failed', draftCount?, needsAttention?, error? }`. On `review`, `draftCount` and `needsAttention` (the drafts with at least one flag) are set. On `failed`, `error` is an `ImportJobErrorCode` (`IMPORT_FILE_INVALID` or `IMPORT_FAILED`), never text; the client shows `ERROR_MESSAGES[error]`; `draftCount` and `needsAttention` are set too when drafts were kept (found before the failure, or kept by a retry; step 4.5) | Server only (`JobRunner`), after the commit: at the end of a run, and from boot recovery when a stuck job runs out of attempts (`failed`, `IMPORT_FAILED`) | Moves to the review step, or shows the failure message with Retry (while the job can still be retried; the client refetches the job for `canRetry`) and, with drafts kept, **Review what was found**. The import-finished email (when the teacher has it on) is sent separately, after the same commit |

Import progress is also readable with `GET /api/imports/:id`, so a teacher who reloads or leaves and comes back sees the current state ("You can leave this page.").

## Rate limits

Every client event is rate limited **per identity** (teacher user id or participant id): all tabs share one budget and reconnecting doesn't reset it. Limits are in memory (one server process in v1) in `apps/api/src/realtime/socketRateLimit.ts`; the wrapper applies them before validation, so a handler can't forget one. Over the limit an event acks `RATE_LIMITED`.

| Events | Limit | Constant |
| --- | --- | --- |
| `answer:save` | 20 per 5 s | `ANSWER_SAVE_RATE_LIMIT` (debounced client sends ~1 per 400 ms at most while typing; the client paces all of a tab's saves, replays included, to at most 10 per second and 20 per 5 s, so one tab is never refused; a `RATE_LIMITED` save, as with two tabs, is sent again after 2 s) |
| `integrity:event` | 20 per 10 s | `INTEGRITY_RATE_LIMIT` (the client sends one event at a time and at most 20 per 10.25 s, so one tab is never refused; a `RATE_LIMITED` event, as with two tabs, stays queued and is sent again after 2 s) |
| `clock:ping` | 5 per 10 s | `CLOCK_RATE_LIMIT` |
| `attempt:watch` | 10 per 10 s | `ATTEMPT_WATCH_RATE_LIMIT` |
| `live:watch`, `live:unwatch` | 20 per 10 s, shared | `LIVE_WATCH_RATE_LIMIT` |
| `session:start`, `session:pause`, `session:resume`, `session:end` | 10 per 10 s, shared | `SESSION_COMMAND_RATE_LIMIT` |
| `participant:allow-rejoin` | 10 per 60 s | `REJOIN_RATE_LIMIT` |

REST rate limits (join, auth, exports) are in `docs/SECURITY.md` › Rate limits.

## Reconnect behaviour (client)

| Situation | Client does |
| --- | --- |
| Socket drops during an exam | Keeps the timer running from the last offset; answers go to the IndexedDB queue; header shows "Offline · answers saved on this device", even with nothing waiting; after 3 s the reconnect banner appears ("Connection lost, reconnecting… Don’t worry, your answers are saved and your timer is kept on the server. Stay on this page.", with **Retry now**). While paused the banner sits above the overlay, without the second sentence. The client connects at once, without waiting for the backoff, when the browser is back online, the page becomes visible again or the student presses **Retry now** |
| Socket reconnects | `attempt:watch` first: no answer is sent before it is answered. If `submitted`, go to result; else replay the queue in `clientSeq` order (10/s), then resume normal saves. Monitoring events that waited go after the answers are saved, or after 3 s at most |
| The tab or browser is closed with answers waiting | They stay in IndexedDB. The next time the exam opens on this device they are merged with the server's answers and replayed |
| The student leaves the exam while offline, or closes the tab with monitoring events waiting | The events stay in `localStorage` and are sent on reconnect, or the next time the exam opens on this device while the attempt is in progress. The server tells them apart by the client's `at`. While the exam is paused they wait for the resume |
| The student submits with answers waiting | "Submitting your answers…" until every answer is saved, then submit. A submit that can't reach the server is sent again on reconnect with the same `submitKey` |
| Deadline passes while offline | At zero the UI locks and shows "Submitting your answers…", waits at most 3 s for the waiting answers and submits, again on reconnect if the server can't be reached. After a drop that submit waits until `attempt:watch` (or `GET /api/student/attempt`) has said how much time is left, since a pause or a resume may have been missed: paused or time left → it is called off and the exam goes on. A submit the student confirmed goes through on reconnect. The server auto-submits with what it has; on reconnect `attempt:watch` returns `submitted` and the score shows. Answers queued after the deadline are dropped, and the result screen says "Some answers were not saved because the connection was lost after time ran out." if any were dropped |
| Teacher's live view drops and reconnects | The same banner with **Retry now**, without the second sentence. On reconnect, re-sends `live:watch` and replaces its state with the snapshot. If that watch fails while the socket is up, it is sent again after 2, 4, 8 and then every 10 s (plus up to 0.5 s at random), and the last state stays on screen under the quiet "Reconnecting…" |
| The lobby can't read the attempt (no connection, 429, 5xx) | Tries again after 1, 2, 4… s, at most 30 s apart, partly at random and after `Retry-After`; a reconnect asks at once if only the network was missing |
| A scheduled session's window opens or closes while the live view is open | Re-sends `live:watch` 500 ms after the boundary, once (step 3.5) |
| Results page of a running session reconnects | Re-sends `live:watch` and refetches the results, since a `roster:update` may have been missed (step 5.1) |
| Sessions page or dashboard reconnects | Refetches the sessions list (and the dashboard's numbers), since a `sessions:changed` may have been missed while offline (step 3.4) |
| Render restart (`server:restarting`) | As a drop, with the quiet "Reconnecting…" banner for at most 90 s, then the normal one; boot recovery on the server auto-submits anything that expired while it was down |
