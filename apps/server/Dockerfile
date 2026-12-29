# syntax=docker/dockerfile:1.7
#
# iEngineer server: the API, the pipeline and the built web app (served from public/). Build from the REPO ROOT:
#   docker build -f apps/server/Dockerfile --build-arg VERSION=1.0.0 -t iengineer-server .
# or via infra/docker-compose.yml. If the @tkottke90 registry needs auth, pass the token as a BuildKit secret (never
# a build arg):
#   NPM_TOKEN=… docker compose -f infra/docker-compose.yml build server
# The design is Docs/Specs/release-deployment.md §3.

# --- Workspace manifests and the lockfile: both install stages start here, so the layers cache across code edits.
FROM node:26-alpine AS manifests
WORKDIR /repo
COPY package.json package-lock.json .npmrc ./
COPY apps/server/package.json apps/server/
COPY apps/frontend/package.json apps/frontend/
COPY apps/tauri-client/package.json apps/tauri-client/
COPY apps/docs/package.json apps/docs/
COPY packages/types/package.json packages/types/
COPY packages/ui/package.json packages/ui/
COPY packages/template-format/package.json packages/template-format/

# --- Everything, to build the web app and the server.
FROM manifests AS build
RUN --mount=type=secret,id=npm_token,required=false \
    NPM_TOKEN="$(cat /run/secrets/npm_token 2>/dev/null || true)"; \
    if [ -n "$NPM_TOKEN" ]; then \
      echo "//npm.artifacts.tdkottke.com/:_authToken=${NPM_TOKEN}" >> .npmrc; \
    fi && \
    npm ci --ignore-scripts && \
    sed -i '/_authToken/d' .npmrc

COPY tsconfig.base.json ./
COPY packages/types packages/types
COPY packages/ui packages/ui
COPY packages/template-format packages/template-format
COPY apps/frontend apps/frontend
COPY apps/server apps/server
RUN npm run build:packages && npm run build -w apps/frontend -w apps/server

# --- Only what the server needs at run time: its production dependencies, not the web app's or the desktop client's.
FROM manifests AS deps
RUN --mount=type=secret,id=npm_token,required=false \
    NPM_TOKEN="$(cat /run/secrets/npm_token 2>/dev/null || true)"; \
    if [ -n "$NPM_TOKEN" ]; then \
      echo "//npm.artifacts.tdkottke.com/:_authToken=${NPM_TOKEN}" >> .npmrc; \
    fi && \
    npm ci --ignore-scripts --omit=dev --workspace apps/server --include-workspace-root=false && \
    sed -i '/_authToken/d' .npmrc

FROM node:26-alpine AS runtime
ARG VERSION=0.0.0-dev
LABEL org.opencontainers.image.title="iEngineer server" \
      org.opencontainers.image.source="https://github.com/tkottke90/iEngineer" \
      org.opencontainers.image.version="${VERSION}"
ENV NODE_ENV=production \
    CONFIG_DIR=/config
WORKDIR /app
COPY --from=deps /repo/package.json ./
COPY --from=deps /repo/node_modules ./node_modules
# Dependencies whose version the other workspaces do not share are not hoisted to the root.
COPY --from=deps /repo/apps/server/node_modules apps/server/node_modules
# node_modules/@iracing-engineer/types is a workspace link to packages/types.
COPY --from=build /repo/packages/types/package.json packages/types/
COPY --from=build /repo/packages/types/dist packages/types/dist
COPY --from=build /repo/apps/server/package.json apps/server/
COPY --from=build /repo/apps/server/dist apps/server/dist
# The migration gate runs the Prisma CLI before the server starts (Docs/Specs/server-migration-gate.md §2).
COPY --from=build /repo/apps/server/prisma.config.ts apps/server/
COPY --from=build /repo/apps/server/migrations apps/server/migrations
COPY --from=build /repo/apps/server/src/prisma apps/server/src/prisma
# The web app, which the server serves from public/.
COPY --from=build /repo/apps/frontend/dist apps/server/public

# Migrate, then exec the server as PID 1 (apps/server/scripts/start.sh).
COPY apps/server/scripts/start.sh apps/server/scripts/start.sh

# The config the user edits is bind-mounted over /config; the server writes its defaults there on a first run.
RUN mkdir -p /config && chown node:node /config

VOLUME /config
WORKDIR /app/apps/server
USER node
EXPOSE 3000

HEALTHCHECK --interval=10s --timeout=3s --start-period=20s --retries=5 \
  CMD wget -qO- http://127.0.0.1:3000/api/health >/dev/null || exit 1

CMD ["sh", "scripts/start.sh"]
