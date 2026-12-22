# The API image. Build it from the root of the repo:
#   docker build -f apps/api/Dockerfile .
#
# Trixie, not bookworm: the import worker needs Python 3.12 or newer, and Debian trixie ships 3.13.
# Every stage uses the same base, so the venv built here finds the same /usr/bin/python3 at run time.

# The import worker's venv, in its own stage: a change to the worker doesn't redo the Node install.
# python3-venv stays in this stage. Every dependency is pinned in pyproject.toml and ships as a
# manylinux wheel, so no compiler. pip itself is removed afterwards: nothing installs at run time.
# pymupdf 2.3 declares onnxruntime, numpy, pymupdf4llm and their dependencies (its layout
# analysis), which the worker never imports: they are uninstalled to save about 200 MB (the worker
# tests pass without them; `pip check` would complain, but pip is gone too). The --help smoke test
# runs after the trim, so the build fails if the worker needs any of them.
FROM node:22-trixie-slim AS python
WORKDIR /repo
RUN apt-get update \
  && apt-get install --yes --no-install-recommends python3-venv \
  && rm -rf /var/lib/apt/lists/*
COPY workers/import workers/import
RUN python3 -m venv /opt/venv \
  && /opt/venv/bin/pip install --no-cache-dir --disable-pip-version-check ./workers/import \
  && /opt/venv/bin/python -m pip uninstall --yes onnxruntime numpy networkx pymupdf4llm pymupdf-layout flatbuffers protobuf psutil tabulate pyyaml \
  && rm -rf /opt/venv/lib/python3.13/site-packages/pymupdf/layout \
  && /opt/venv/bin/python -I -m gradify_import --help > /dev/null \
  && /opt/venv/bin/python -m pip uninstall --yes --quiet pip

FROM node:22-trixie-slim AS build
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

FROM node:22-trixie-slim
ENV NODE_ENV=production
WORKDIR /app

# The import worker's runtime: Python (no pip, no venv tools, no compilers) and Tesseract with its
# English data. prlimit (util-linux, already in the base) sets the worker's memory and CPU limits.
RUN apt-get update \
  && apt-get install --yes --no-install-recommends python3 tesseract-ocr tesseract-ocr-eng \
  && rm -rf /var/lib/apt/lists/* \
  && command -v prlimit \
  && command -v tesseract

RUN useradd --system --no-create-home --shell /usr/sbin/nologin app

# Owned by root, so the running API can't change its own code or the worker.
COPY --from=python /opt/venv /opt/venv
COPY --from=build /out/package.json ./
COPY --from=build /out/node_modules ./node_modules
COPY --from=build /repo/apps/api/dist ./dist
ENV IMPORT_PYTHON_BIN=/opt/venv/bin/python
RUN "$IMPORT_PYTHON_BIN" -I -m gradify_import --help > /dev/null

USER app
# The API listens on $PORT (Render sets it). Migrations are not run here: see README, Deploy checklist.
# Node is started directly, not through pnpm, so it receives SIGTERM and shuts down cleanly.
CMD ["node", "--enable-source-maps", "dist/main.js"]
