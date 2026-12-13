# Gradify

Gradify is an online exam platform for teachers: build or import an exam, publish it, and follow it live.
Students join with a code and need no account; the server keeps the time and grades the answers.

"Gradify" is a working name.

## Run it locally

You need:

- [pnpm](https://pnpm.io/installation) 12. The exact version is pinned in `package.json`.
- [Docker](https://docs.docker.com/get-started/get-docker/), for Postgres, Redis and Mailpit.
- [Python](https://www.python.org/downloads/) 3.12 or newer, only to work on the import worker.

The project runs on Node 22. `pnpm install` downloads it for this repo's scripts, so your own Node
version can stay as it is.

### Local setup

1. Install the dependencies:

   ```sh
   pnpm install
   ```

2. Copy `.env.example` to both apps. The defaults already point at Docker, and git ignores the copies.

   ```sh
   cp .env.example apps/api/.env
   cp .env.example apps/web/.env.local
   ```

3. Start Docker Desktop, then start Postgres, Redis and Mailpit. The command returns once all three
   are healthy.

   ```sh
   pnpm db:up
   ```

| Service  | Address                                                      |
| -------- | ------------------------------------------------------------ |
| Postgres | `localhost:5432` (user, password and database are `gradify`) |
| Redis    | `localhost:6379`                                             |
| Mailpit  | SMTP on `localhost:1025`, inbox at <http://localhost:8025>   |

In development every email goes to Mailpit, never to a real inbox. `pnpm db:down` stops the services
and keeps the Postgres data; `docker compose down -v` also deletes it.

### Start the apps

```sh
pnpm db:migrate
pnpm db:seed
pnpm dev
```

The web app runs on <http://localhost:3000> and the API on <http://localhost:4000>.

To check the API, open <http://localhost:4000/api/health>. The same path on port 3000 checks that the web
app reaches it. Colours and components are at <http://localhost:3000/dev/design-system>.

> **Setup in progress.** Every page opens, but only shows a placeholder. The demo teacher has no
> password yet, so it can't be used to sign in.

### Sign in with Google (optional)

Without a Google client, the Google buttons come straight back to sign-in with an error. To try
it with your own Google account:

1. In [Google Cloud Console](https://console.cloud.google.com/apis/credentials), create an
   **OAuth client ID** of type **Web application** (set up the consent screen first if asked, with
   yourself as a test user).
2. Add `http://localhost:3000` under **Authorized JavaScript origins** and
   `http://localhost:3000/api/auth/google/callback` under **Authorized redirect URIs**. The callback
   goes through the web app, so its cookies stay first-party.
3. Put the client ID and secret in `apps/api/.env` as `GOOGLE_CLIENT_ID` and
   `GOOGLE_CLIENT_SECRET`, then restart `pnpm dev`.

In production the redirect URI is `APP_URL/api/auth/google/callback`.

### Import worker (Python)

The worker that reads PDF and Word exams has its own Python environment. Create it once, in
PowerShell on Windows:

```powershell
cd workers/import
python -m venv .venv
.venv\Scripts\python -m pip install -e ".[dev]"
cd ../..
```

On macOS and Linux, use `python3 -m venv .venv` and `.venv/bin/python` instead.

Then run its tests from the root of the repo. The environment doesn't need to be activated.

```sh
pnpm py:test
```

### End-to-end tests

Download the test browsers once, and again whenever Playwright is updated:

```sh
pnpm --filter @gradify/e2e exec playwright install chromium webkit
```

`pnpm e2e` then opens the site in desktop Chromium and in WebKit at phone size (390 px wide). It starts
the web app and the API, or uses the ones already running on ports 3000 and 4000. The sign-in tests need
the database: run `pnpm db:up` and `pnpm db:migrate` first. Before the tests it empties the local Redis
(rate-limit counters only) and creates the test teacher `e2e.teacher@example.com`. Locally the tests run
one at a time, because the dev servers, Docker and two browsers share one machine.

## Commands

| Command                        | What it does                                        |
| ------------------------------ | --------------------------------------------------- |
| `pnpm dev`                     | Start the web app and the API                       |
| `pnpm build`                   | Build every workspace                               |
| `pnpm db:up` / `pnpm db:down`  | Start or stop Postgres, Redis and Mailpit in Docker |
| `pnpm db:logs`                 | Follow the logs of those three services             |
| `pnpm db:migrate`              | Apply Prisma migrations to the local database       |
| `pnpm db:seed`                 | Load demo data, or replace it                       |
| `pnpm db:reset`                | Empty the local database, migrate and seed it       |
| `pnpm db:studio`               | Browse the local database                           |
| `pnpm lint` / `pnpm typecheck` | Check code style and types                          |
| `pnpm format` / `format:check` | Format with Prettier, or only check                 |
| `pnpm test`                    | Unit tests                                          |
| `pnpm test:int`                | API integration tests (needs Docker)                |
| `pnpm e2e`                     | Playwright end-to-end tests                         |
| `pnpm py:test` / `py:lint`     | Test or lint the import worker                      |

## Checks on GitHub

Every push and pull request runs lint, type checks, unit, integration, import worker and Playwright tests
(`.github/workflows/ci.yml`). It also fails when a production dependency has a known high or critical
vulnerability; `pnpm audit --prod` shows the details. Dependabot proposes updates every week.

## Where things are

| Folder            | What it holds                                            |
| ----------------- | -------------------------------------------------------- |
| `apps/web`        | Next.js app: every screen                                |
| `apps/api`        | NestJS API, real-time gateway and background jobs        |
| `packages/shared` | Types, zod schemas, events and constants used by both    |
| `workers/import`  | Python program that reads PDF and Word exams             |
| `e2e`             | Playwright tests                                         |
| `docs`            | Product spec (`SPEC.md`), architecture, security, design |
