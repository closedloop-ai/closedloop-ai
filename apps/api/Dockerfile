# syntax=docker/dockerfile:1

FROM node:24-slim AS base
ARG NODE_EXTRA_CA_CERTS
ARG SSL_CERT_FILE
ENV PNPM_HOME=/pnpm
ENV PATH=$PNPM_HOME:$PATH
ENV PNPM_STORE_PATH=/pnpm/store
ENV NEXT_TELEMETRY_DISABLED=1
RUN corepack enable

FROM base AS pruner
WORKDIR /repo
COPY . .
RUN --mount=type=secret,id=cloud_ca,target=/etc/ssl/certs/ca-certificates.crt,mode=0444 \
    --mount=type=cache,id=cl-e2e-pnpm-store,target=/pnpm/store,sharing=locked \
    corepack prepare --activate && \
    pnpm config set store-dir "${PNPM_STORE_PATH}" && \
    pnpm config set fetch-retries 5 && \
    pnpm config set fetch-retry-mintimeout 20000 && \
    pnpm config set fetch-retry-maxtimeout 120000 && \
    pnpm config set fetch-timeout 600000 && \
    turbo_version="$(node -p "require('./package.json').devDependencies.turbo.match(/[0-9.]+/)[0]")" && \
    pnpm dlx "turbo@${turbo_version}" prune api --docker

FROM base AS builder
WORKDIR /app
ARG TURBO_TEAM=""
ARG TURBO_API=""
ENV NODE_OPTIONS=--max-old-space-size=4096
COPY --from=pruner /repo/out/json/ ./
COPY --from=pruner /repo/pnpm-lock.yaml ./pnpm-lock.yaml
COPY --from=pruner /repo/pnpm-workspace.yaml ./pnpm-workspace.yaml
COPY --from=pruner /repo/patches/ ./patches/
RUN --mount=type=secret,id=cloud_ca,target=/etc/ssl/certs/ca-certificates.crt,mode=0444 \
    corepack prepare --activate
RUN --mount=type=secret,id=cloud_ca,target=/etc/ssl/certs/ca-certificates.crt,mode=0444 \
    --mount=type=cache,id=cl-e2e-pnpm-store,target=/pnpm/store,sharing=locked \
    pnpm config set store-dir "${PNPM_STORE_PATH}" && \
    pnpm config set fetch-retries 5 && \
    pnpm config set fetch-retry-mintimeout 20000 && \
    pnpm config set fetch-retry-maxtimeout 120000 && \
    pnpm config set fetch-timeout 600000 && \
    pnpm install --frozen-lockfile --filter api... --ignore-scripts --prefer-offline
ENV PNPM_CONFIG_VERIFY_DEPS_BEFORE_RUN=false
RUN pnpm config set ignore-scripts true
COPY --from=pruner /repo/out/full/ ./
COPY --from=pruner /repo/scripts/run-untraced.mjs ./scripts/
RUN --mount=type=secret,id=cloud_ca,target=/etc/ssl/certs/ca-certificates.crt,mode=0444 \
    pnpm --filter @repo/database exec prisma generate --no-hints --schema=./prisma/schema.prisma
RUN --mount=type=secret,id=cloud_ca,target=/etc/ssl/certs/ca-certificates.crt,mode=0444 \
    pnpm --filter @closedloop-ai/telemetry-contract build
RUN --mount=type=secret,id=cloud_ca,target=/etc/ssl/certs/ca-certificates.crt,mode=0444 \
    --mount=type=secret,id=turbo_token,required=false \
    --mount=type=secret,id=turbo_signature_key,required=false \
    if [ -s /run/secrets/turbo_token ]; then export TURBO_TOKEN="$(cat /run/secrets/turbo_token)"; fi && \
    if [ -s /run/secrets/turbo_signature_key ]; then export TURBO_REMOTE_CACHE_SIGNATURE_KEY="$(cat /run/secrets/turbo_signature_key)"; fi && \
    if [ -n "${TURBO_TEAM}" ]; then export TURBO_TEAM; fi && \
    if [ -n "${TURBO_API}" ]; then export TURBO_API; fi && \
    unset OTEL_EXPORTER_OTLP_TRACES_ENDPOINT OTEL_EXPORTER_OTLP_TRACES_PROTOCOL OTEL_TRACES_EXPORTER && \
    pnpm exec turbo run build --filter=api --only

FROM base AS runner
WORKDIR /app
ENV NODE_ENV=production
ENV HOST=0.0.0.0
ENV PORT=3002
COPY --from=builder /app/node_modules ./node_modules
COPY --from=builder --exclude=node_modules /app/ ./
ENV PNPM_CONFIG_VERIFY_DEPS_BEFORE_RUN=false
EXPOSE 3002
WORKDIR /app/apps/api
CMD ["node", "--import", "tsx", "server.ts"]
