# Gradify

Gradify is an online exam platform for teachers: build or import an exam, publish it, and follow it live.
Students join with a code and need no account; the server keeps the time and grades the answers.

"Gradify" is a working name.

## Run it locally

You need:

- [pnpm](https://pnpm.io/installation) 12. The exact version is pinned in `package.json`.
- [Docker](https://docs.docker.com/get-started/get-docker/), for Postgres, Redis and Mailpit.

The project runs on Node 22. `pnpm install` downloads it for this repo's scripts, so your own Node
version can stay as it is.

```sh
pnpm install
pnpm db:up
pnpm db:migrate
pnpm db:seed
pnpm dev
```

The web app runs on <http://localhost:3000> and the API on <http://localhost:4000>.

> **Setup in progress.** Only `pnpm install`, `pnpm lint` and `pnpm format` do real work today. The
> `db:*` commands fail, and `dev`, `build`, `typecheck` and the test commands have nothing to run,
> until the apps are added.

## Commands

| Command                        | What it does                                        |
| ------------------------------ | --------------------------------------------------- |
| `pnpm dev`                     | Start the web app and the API                       |
| `pnpm build`                   | Build every workspace                               |
| `pnpm db:up` / `pnpm db:down`  | Start or stop Postgres, Redis and Mailpit in Docker |
| `pnpm db:migrate`              | Apply Prisma migrations to the local database       |
| `pnpm db:seed`                 | Load demo data                                      |
| `pnpm lint` / `pnpm typecheck` | Check code style and types                          |
| `pnpm format` / `format:check` | Format with Prettier, or only check                 |
| `pnpm test`                    | Unit tests                                          |
| `pnpm test:int`                | API integration tests (needs Docker)                |
| `pnpm e2e`                     | Playwright end-to-end tests                         |

## Where things are

| Folder            | What it holds                                            |
| ----------------- | -------------------------------------------------------- |
| `apps/web`        | Next.js app: every screen                                |
| `apps/api`        | NestJS API, real-time gateway and background jobs        |
| `packages/shared` | Types, zod schemas, events and constants used by both    |
| `workers/import`  | Python program that reads PDF and Word exams             |
| `e2e`             | Playwright tests                                         |
| `docs`            | Product spec (`SPEC.md`), architecture, security, design |
