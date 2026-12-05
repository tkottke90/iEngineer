# syntax=docker/dockerfile:1.7
#
# iEngineer hub (hono-preact on Node). Build from the REPO ROOT:
#   docker build -f apps/hub-server/Dockerfile -t iengineer-hub .
# or via infra/docker-compose.yml. If the @tkottke90 registry needs auth,
# pass the token as a BuildKit secret (never a build arg):
#   NPM_TOKEN=… docker compose -f infra/docker-compose.yml build hub

FROM node:22-alpine AS build
WORKDIR /repo

# Workspace manifests first so the dependency layer caches across code edits.
COPY package.json package-lock.json .npmrc ./
COPY scripts/patch-hono-preact.mjs scripts/
COPY apps/hub-server/package.json apps/hub-server/
COPY apps/tauri-client/package.json apps/tauri-client/
COPY packages/types/package.json packages/types/
COPY packages/ui/package.json packages/ui/
RUN --mount=type=secret,id=npm_token,required=false \
    NPM_TOKEN="$(cat /run/secrets/npm_token 2>/dev/null || true)"; \
    if [ -n "$NPM_TOKEN" ]; then \
      echo "//npm.artifacts.tdkottke.com/:_authToken=${NPM_TOKEN}" >> .npmrc; \
    fi && \
    npm ci && \
    sed -i '/_authToken/d' .npmrc

COPY tsconfig.base.json ./
COPY packages/types packages/types
COPY apps/hub-server apps/hub-server
RUN npm run build -w packages/types && npm run build -w apps/hub-server \
 && npm prune --omit=dev

FROM node:22-alpine AS runtime
ENV NODE_ENV=production \
    PORT=3000
WORKDIR /app
COPY --from=build /repo/package.json ./
COPY --from=build /repo/node_modules ./node_modules
# node_modules/@iracing-engineer/types is a workspace link to packages/types.
COPY --from=build /repo/packages/types/package.json packages/types/
COPY --from=build /repo/packages/types/dist packages/types/dist
COPY --from=build /repo/apps/hub-server/package.json apps/hub-server/
COPY --from=build /repo/apps/hub-server/dist apps/hub-server/dist
COPY --from=build /repo/apps/hub-server/migrations apps/hub-server/migrations

WORKDIR /app/apps/hub-server
RUN mkdir -p logs && chown node:node logs
USER node
EXPOSE 3000
HEALTHCHECK --interval=10s --timeout=3s --start-period=10s --retries=5 \
  CMD wget -qO- "http://127.0.0.1:${PORT}/healthz" >/dev/null || exit 1
CMD ["node", "dist/server/server-entry.js"]
