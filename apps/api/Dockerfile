# ============================================================================
# Washy Washy API — production image
#
# Multi-stage so the runtime layer carries no compiler, no dev dependencies
# and no source. Targets Cloud Run: listens on $PORT, runs unprivileged,
# handles SIGTERM cleanly for zero-downtime revisions.
#
# Build context is the REPO ROOT, not apps/api — this is an npm workspace and
# there is exactly one package-lock.json, at the root:
#   docker build -f apps/api/Dockerfile -t api .
# ============================================================================

# NOTE: the prisma CLI is a runtime dependency, not a dev one, so the image can
# run `prisma migrate deploy` as a Cloud Run job without reaching the network.

# ── Stage 1: dependencies ───────────────────────────────────────────────────
FROM node:22-bookworm-slim AS deps

WORKDIR /app

# argon2 and sharp compile native bindings; these are the minimum to build them.
RUN apt-get update && apt-get install -y --no-install-recommends \
      python3 make g++ openssl ca-certificates \
    && rm -rf /var/lib/apt/lists/*

# Every workspace manifest the lockfile references has to exist before npm ci
# will resolve, even the ones this image does not install.
COPY package.json package-lock.json ./
COPY apps/api/package.json ./apps/api/
COPY apps/admin/package.json ./apps/admin/
COPY apps/api/prisma ./apps/api/prisma

# Two installs: the prod tree is snapshotted for the runtime layer, then dev
# dependencies are added on top so the build stage can compile.
RUN npm ci --omit=dev --ignore-scripts -w @washy/api --include-workspace-root \
    && npm rebuild argon2 sharp \
    && cp -R node_modules /tmp/prod_node_modules \
    && npm ci --ignore-scripts -w @washy/api --include-workspace-root \
    && npm rebuild argon2 sharp

# ── Stage 2: build ──────────────────────────────────────────────────────────
FROM deps AS build

WORKDIR /app
COPY apps/api/tsconfig.json apps/api/tsconfig.build.json apps/api/nest-cli.json ./apps/api/
COPY apps/api/src ./apps/api/src

# Prisma generates into the hoisted /app/node_modules/.prisma.
RUN npm run prisma:generate -w @washy/api \
    && npm run build -w @washy/api

# ── Stage 3: runtime ────────────────────────────────────────────────────────
FROM node:22-bookworm-slim AS runtime

# openssl is required by Prisma's query engine; the rest is dropped.
RUN apt-get update && apt-get install -y --no-install-recommends \
      openssl ca-certificates dumb-init \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app

ENV NODE_ENV=production \
    PORT=8080 \
    TZ=UTC \
    NODE_OPTIONS="--max-old-space-size=768"

COPY --from=deps  /tmp/prod_node_modules ./node_modules
COPY --from=build /app/node_modules/.prisma ./node_modules/.prisma
COPY --from=build /app/node_modules/@prisma ./node_modules/@prisma
COPY --from=build /app/apps/api/dist ./dist
COPY --from=build /app/apps/api/prisma ./prisma
COPY apps/api/package.json ./

# Never run as root. Cloud Run does not enforce this; defence in depth does.
RUN groupadd --system --gid 1001 washy \
    && useradd --system --uid 1001 --gid washy washy \
    && chown -R washy:washy /app
USER washy

EXPOSE 8080

# Cloud Run probes this; it is dependency-free by design so a database blip
# does not cause a restart loop.
HEALTHCHECK --interval=30s --timeout=3s --start-period=20s --retries=3 \
  CMD node -e "require('http').get('http://127.0.0.1:'+(process.env.PORT||8080)+'/health',r=>process.exit(r.statusCode===200?0:1)).on('error',()=>process.exit(1))"

# dumb-init reaps zombies and forwards SIGTERM so in-flight requests drain.
ENTRYPOINT ["dumb-init", "--"]
CMD ["node", "dist/main.js"]
