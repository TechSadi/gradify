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

The worker reads scanned pages with Tesseract OCR 5, which is installed separately, with its
English (`eng`) data:

- Windows: run the UB Mannheim installer (`winget install UB-Mannheim.TesseractOCR`, or download it
  from github.com/UB-Mannheim/tesseract/wiki), then add `C:\Program Files\Tesseract-OCR` to `PATH`
  and open a new terminal.
- macOS: `brew install tesseract`
- Linux (Debian, Ubuntu): `sudo apt-get install tesseract-ocr tesseract-ocr-eng`

Check it with `tesseract --version`. The worker tests fail (they don't skip) when Tesseract isn't
on `PATH`.

Then run its tests from the root of the repo. The environment doesn't need to be activated.

```sh
pnpm py:test
```

For the API to run imports in `pnpm dev`, point `IMPORT_PYTHON_BIN` in `apps/api/.env` at this
venv's Python, as an absolute path (the worker runs in a temp folder, so a relative path doesn't
work), then restart `pnpm dev`:

- Windows: `IMPORT_PYTHON_BIN=C:/path/to/repo/workers/import/.venv/Scripts/python.exe`
- macOS and Linux: `IMPORT_PYTHON_BIN=/path/to/repo/workers/import/.venv/bin/python`

The Docker image has its own venv at `/opt/venv` and sets `IMPORT_PYTHON_BIN` itself.

After pulling changes to `workers/import/pyproject.toml`, install again with
`.venv\Scripts\python -m pip install -e ".[dev]"` (from `workers/import`).

The test papers in `workers/import/tests/fixtures` and their expected drafts in `tests/golden` are
generated from `tests/fixture_specs.py`. After changing a spec, regenerate both from `workers/import`
with `.venv\Scripts\python tests/make_fixtures.py`, run `pnpm format` and commit the results.

`tests/test_memory.py` checks that the worker stays under `IMPORT_MAX_MEMORY_KB` on the largest
scanned fixture. The limit only exists on Linux, so the test skips on Windows and macOS; CI runs
it. To run it on another machine, use Docker from the root of the repo (Git Bash shown; on macOS
use `$(pwd)` instead of `$(pwd -W)`). It copies the worker into the container, so nothing on your
machine changes, and prints the peak memory:

```sh
MSYS_NO_PATHCONV=1 docker run --rm -v "$(pwd -W)/workers/import:/src:ro" python:3.12-slim bash -c '
set -e
apt-get update -qq && apt-get install -y -qq tesseract-ocr tesseract-ocr-eng > /dev/null
mkdir /w && cd /src && tar --exclude=.venv --exclude="*.egg-info" -cf - . | tar -C /w -xf -
cd /w && pip install -q --root-user-action=ignore ".[dev]"
python -m pytest tests/test_memory.py -p no:cacheprovider -rs'
```

Add `-e IMPORT_MAX_MEMORY_KB=<n>` after `--rm` to try another limit.

### End-to-end tests

Download the test browsers once, and again whenever Playwright is updated:

```sh
pnpm --filter @gradify/e2e exec playwright install chromium webkit
```

`pnpm e2e` then opens the site in desktop Chromium and in WebKit at phone size (390 px wide). It starts
the API and a production build of the web app (`next build`, then `next start`), so no test waits for a
page to compile. It uses servers already running on ports 3000 and 4000 instead: stop `pnpm dev` first,
or the tests run against the slower dev server. `E2E_WEB=dev pnpm e2e` uses the dev server on purpose,
which is handier while writing one test. The sign-in tests need the database: run `pnpm db:up` and
`pnpm db:migrate` first. Before the tests it empties the local Redis (rate-limit counters only) and
creates the test teacher `e2e.teacher@example.com`. Locally the tests run one at a time, because the
servers, Docker and two browsers share one machine; try more workers with `E2E_WORKERS=2 pnpm e2e`.

While working on a step, run only the specs it touches, for example
`pnpm --filter @gradify/e2e exec playwright test live.spec.ts` (add `--project=mobile-webkit` for the
390 px project only). Run the whole suite on both projects once before the pull request.
`pnpm e2e:mobile` runs only the 390 px WebKit project. The full student run (`student-flow.spec.ts`, WebKit only) waits for a real
2-minute timer to reach zero, so it takes a few minutes on its own. `a11y.spec.ts` runs axe-core
(WCAG 2.2 A/AA rules) on every student page.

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
| `pnpm storage:cors`            | Set the CORS rule on the B2 uploads bucket          |
| `pnpm lint` / `pnpm typecheck` | Check code style and types                          |
| `pnpm format` / `format:check` | Format with Prettier, or only check                 |
| `pnpm test`                    | Unit tests                                          |
| `pnpm test:int`                | API integration tests (needs Docker)                |
| `pnpm e2e`                     | Playwright end-to-end tests                         |
| `pnpm e2e:mobile`              | Only the 390 px WebKit (phone) project              |
| `pnpm py:test` / `py:lint`     | Test or lint the import worker                      |

## Checks on GitHub

Every push and pull request runs lint, type checks, unit, integration, import worker and Playwright tests
(`.github/workflows/ci.yml`). It also fails when a production dependency has a known high or critical
vulnerability; `pnpm audit --prod` shows the details. Dependabot proposes updates every week.

## Deploy checklist

The API runs on Render (Docker, `apps/api/render.yaml`), the web app on Vercel, the database on Neon. Once
set up, both deploy by themselves on every push to `main`. Never push to `main` while an exam is running.

Keep every password and key below in a password manager, never in a file in this repo.

### 1. Create the services

- [ ] `main` contains what you want to deploy.
- [ ] [Neon](https://neon.com): a project in a region near Frankfurt, where `render.yaml` puts the API. Copy
      both connection strings: **pooled** (the host contains `-pooler`) and **direct**.
- [ ] [Upstash](https://upstash.com): a Redis database in a nearby region. Copy the `rediss://` address.
- [ ] [Backblaze B2](https://www.backblaze.com/cloud-storage): a **private** bucket and an application key
      limited to that bucket. The API doesn't start in production without these values.
- [ ] In the bucket's lifecycle settings, choose **Use custom lifecycle rules** and add both rules below.
      The custom option replaces **Keep only the last version of the file**; the first rule does the same
      job. Save, then reopen the settings to check that both rules are there.
  - Deleted and replaced files go after a day: leave `fileNamePrefix` and `daysFromUploadingToHiding`
    blank, `daysFromHidingToDeleting` 1. A number in `daysFromUploadingToHiding` here would delete every
    file in the bucket, avatars included.
  - Imported files go 30 days after upload: `fileNamePrefix` `imports/`, `daysFromUploadingToHiding` 29,
    `daysFromHidingToDeleting` 1.
- [ ] Let browsers upload to the bucket: with the `S3_*` values and `APP_ORIGIN` set (in `apps/api/.env`
      or the shell), run `pnpm storage:cors` once. It allows `PUT` from `APP_ORIGIN` and
      `http://localhost:3000`. It needs a key that can change bucket settings (`writeBuckets`), so use a
      master or admin key for this run only, not the app's key.
- [ ] [Resend](https://resend.com): an API key with sending access only. Without your own domain, send
      from `onboarding@resend.dev`; Resend then delivers only to your own address, so nobody else can
      verify an account yet.

### 2. Migrate the Neon database

Run this on your PC, in PowerShell, from the root of the repo. Paste the **direct** connection string
when asked.

```powershell
$env:DIRECT_DATABASE_URL = Read-Host "Neon direct URL"
pnpm --filter "@gradify/api" exec prisma migrate deploy
Remove-Item Env:DIRECT_DATABASE_URL
```

The second line prints the host it connects to: check that it is Neon, not `localhost`. The last line
matters, because `pnpm db:migrate` would otherwise keep using Neon in that window.

The API doesn't migrate when it starts. Each time a change adds a folder to `apps/api/prisma/migrations`,
run this again **before** you push to `main`.

### 3. Render (API)

- [ ] In Render, choose **New > Blueprint**, pick this repo and the branch `main`, and set the Blueprint
      path to `apps/api/render.yaml`.
- [ ] Fill in the variables. If Render refuses an empty optional one, type its default or delete it
      afterwards.

| Variable                   | Value                                                                              |
| -------------------------- | ---------------------------------------------------------------------------------- |
| `NODE_ENV`                 | `production`                                                                       |
| `APP_NAME`                 | `Gradify`                                                                          |
| `APP_URL`                  | Address of the web app, such as `https://gradiffy.vercel.app` (adjusted in step 5) |
| `APP_ORIGIN`               | The same address, with no path and no `/` at the end                               |
| `TRUST_PROXY_HOPS`         | `2` (Vercel and Render)                                                            |
| `DATABASE_URL`             | Neon **pooled** connection string                                                  |
| `DIRECT_DATABASE_URL`      | Neon **direct** connection string                                                  |
| `REDIS_URL`                | Upstash address, starting with `rediss://`                                         |
| `JWT_SECRET`               | A new secret (command below)                                                       |
| `ACCESS_TOKEN_TTL_SECONDS` | `900`                                                                              |
| `REFRESH_TOKEN_TTL_DAYS`   | `30`                                                                               |
| `IP_HASH_SECRET`           | Another new secret, different from `JWT_SECRET`                                    |
| `PROXY_SECRET`             | A third new secret. Vercel gets the same value                                     |
| `GOOGLE_CLIENT_ID`         | Optional: from Google Cloud Console. Set both Google values, or neither            |
| `GOOGLE_CLIENT_SECRET`     | Optional: same place                                                               |
| `S3_ENDPOINT`              | `https://` plus the endpoint shown on the B2 bucket                                |
| `S3_REGION`                | The region part of that endpoint, such as `eu-central-003`                         |
| `S3_ACCESS_KEY_ID`         | B2 `keyID`                                                                         |
| `S3_SECRET_ACCESS_KEY`     | B2 `applicationKey`                                                                |
| `S3_BUCKET_UPLOADS`        | Name of the B2 bucket                                                              |
| `EMAIL_TRANSPORT`          | `resend`                                                                           |
| `RESEND_API_KEY`           | Resend API key                                                                     |
| `EMAIL_FROM`               | `onboarding@resend.dev`, or `no-reply@<your domain>` once Resend has verified it   |
| `SENTRY_DSN`               | Optional: DSN of a Sentry project for the API                                      |
| `IMPORT_PYTHON_BIN`        | `/opt/venv/bin/python` (the image sets it too)                                     |
| `IMPORT_MAX_MEMORY_KB`     | `300000`                                                                           |
| `LOG_LEVEL`                | `info`                                                                             |

Run this once for each secret:

```sh
node -e "console.log(require('crypto').randomBytes(64).toString('base64url'))"
```

Don't add `PORT` or `RENDER_GIT_COMMIT` (Render sets them), or `SMTP_HOST` and `SMTP_PORT` (development
only). Render asks for values only when the Blueprint is created: if `render.yaml` gains a variable later,
add it by hand under **Environment**. If a value is wrong, the deploy fails and its log names the variable.

### 4. Vercel (web app)

- [ ] Import this repo and set **Root Directory** to `apps/web`. Keep the detected framework (Next.js) and
      commands, and keep files outside the root directory included, because the app needs
      `packages/shared`.
- [ ] Add the variables **before** the first deploy, for Production and Preview:

| Variable                       | Value                                                                 |
| ------------------------------ | --------------------------------------------------------------------- |
| `API_ORIGIN`                   | Render address of the API, such as `https://gradify-api.onrender.com` |
| `PROXY_SECRET`                 | The same value as on Render. The API refuses requests without it      |
| `NEXT_PUBLIC_SOCKET_URL`       | The same Render address                                               |
| `NEXT_PUBLIC_APP_URL`          | Address of the web app, the same as `APP_URL`                         |
| `NEXT_PUBLIC_APP_NAME`         | `Gradify`                                                             |
| `NEXT_PUBLIC_SENTRY_DSN`       | Optional: DSN of a Sentry project for the web app                     |
| `ENABLE_EXPERIMENTAL_COREPACK` | `1`, so that Vercel uses the pnpm version pinned in `package.json`    |

No address ends with a `/`. These values are built into the app: after changing one, redeploy.

Preview deployments show the pages, but signing in fails there: the API accepts only `APP_ORIGIN`.

### 5. Connect the two

- [ ] If Vercel gave the app another address than expected, correct `APP_URL` and `APP_ORIGIN` on Render and
      `NEXT_PUBLIC_APP_URL` on Vercel, then redeploy both.
- [ ] With Google sign-in: add the address to the authorized JavaScript origins, and
      `<address>/api/auth/google/callback` to the authorized redirect URIs.

### 6. Check it

- [ ] `https://<Render address>/api/health` answers `"ok":true`, with the commit you pushed as `release`.
      The first answer can take a minute, because the free service sleeps after 15 minutes without visits.
- [ ] `https://<Render address>/api/health/ready` answers `"db":"up"`. Don't let a monitor call this one: it
      wakes the database.
- [ ] `https://<Vercel address>/api/health` gives the same answer as Render, through the web app.
- [ ] `https://<Render address>/api/users/me` answers `FORBIDDEN`, and the same path on the Vercel address
      answers `UNAUTHENTICATED`. If both say `FORBIDDEN`, the two `PROXY_SECRET` values differ.
- [ ] Sign up with your own email address, enter the code, and sign out and in again.
- [ ] Rate limits count each visitor separately. On your PC, ask for a password reset for six different
      made-up addresses: the sixth is refused. Then try once on a phone using mobile data: it must work. If
      the phone is refused too, `TRUST_PROXY_HOPS` is too low.
- [ ] Have [cron-job.org](https://cron-job.org) or UptimeRobot open `https://<Render address>/api/health`
      every 10 minutes, so the API stays awake.

## Where things are

| Folder            | What it holds                                            |
| ----------------- | -------------------------------------------------------- |
| `apps/web`        | Next.js app: every screen                                |
| `apps/api`        | NestJS API, real-time gateway and background jobs        |
| `packages/shared` | Types, zod schemas, events and constants used by both    |
| `workers/import`  | Python program that reads PDF and Word exams             |
| `e2e`             | Playwright tests                                         |
| `docs`            | Product spec (`SPEC.md`), architecture, security, design |
