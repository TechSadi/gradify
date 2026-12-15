# The API image. Build it from the root of the repo:
#   docker build -f apps/api/Dockerfile .

FROM node:22-bookworm-slim AS build
WORKDIR /repo

# The manifests first: the install is repeated only when they change.
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/
COPY e2e/package.json e2e/
COPY packages/shared/package.json packages/shared/
# The same pnpm as everywhere else: the version pinned in package.json.
RUN npm install --global "$(node -p "require('./package.json').packageManager")"
RUN pnpm install --frozen-lockfile --filter "@gradify/api..."

COPY tsconfig.base.json ./
COPY packages/shared packages/shared
COPY apps/api apps/api
RUN pnpm --filter @gradify/api run db:generate \
  && pnpm --filter @gradify/api run build \
  && pnpm --filter @gradify/api deploy --prod /out

FROM node:22-bookworm-slim
ENV NODE_ENV=production
WORKDIR /app

# Phase 4 (import and OCR) goes here: apt-get install tesseract-ocr tesseract-ocr-eng and
# python3-venv, then workers/import in a venv at /opt/venv (IMPORT_PYTHON_BIN).

RUN useradd --system --no-create-home --shell /usr/sbin/nologin app

# Owned by root, so the running API can't change its own code.
COPY --from=build /out/package.json ./
COPY --from=build /out/node_modules ./node_modules
COPY --from=build /repo/apps/api/dist ./dist

USER app
# The API listens on $PORT (Render sets it). Migrations are not run here: see README, Deploy checklist.
# Node is started directly, not through pnpm, so it receives SIGTERM and shuts down cleanly.
CMD ["node", "--enable-source-maps", "dist/main.js"]
