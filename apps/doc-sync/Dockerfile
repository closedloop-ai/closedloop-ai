# syntax=docker/dockerfile:1

FROM node:24-slim AS pruner
ARG NODE_EXTRA_CA_CERTS
ARG SSL_CERT_FILE

RUN corepack enable

WORKDIR /repo
COPY . .
RUN --mount=type=secret,id=cloud_ca,target=/etc/ssl/certs/ca-certificates.crt,mode=0444 \
    corepack prepare --activate && \
    turbo_version="$(node -p "require('./package.json').devDependencies.turbo.match(/[0-9.]+/)[0]")" && \
    pnpm dlx "turbo@${turbo_version}" prune doc-sync --docker

FROM node:24-slim AS builder
ARG NODE_EXTRA_CA_CERTS
ARG SSL_CERT_FILE

RUN corepack enable

WORKDIR /app

COPY --from=pruner /repo/out/json/ ./
COPY --from=pruner /repo/pnpm-lock.yaml /repo/pnpm-workspace.yaml ./
COPY --from=pruner /repo/patches/ patches/
RUN --mount=type=secret,id=cloud_ca,target=/etc/ssl/certs/ca-certificates.crt,mode=0444 \
    corepack prepare --activate
COPY tsconfig.json ./

RUN --mount=type=secret,id=cloud_ca,target=/etc/ssl/certs/ca-certificates.crt,mode=0444 \
    pnpm install --frozen-lockfile --filter doc-sync... --ignore-scripts
ENV PNPM_CONFIG_VERIFY_DEPS_BEFORE_RUN=false

COPY --from=pruner /repo/out/full/ ./

COPY packages/database/scripts/rds-ca-bundle.ts /tmp/rds-ca-bundle.mts
RUN node --input-type=module -e " \
  import { writeFileSync } from 'node:fs'; \
  import { X509Certificate } from 'node:crypto'; \
  const bundle = await import('/tmp/rds-ca-bundle.mts'); \
  const pems = bundle.AWS_RDS_CA_BUNDLE.match(/-----BEGIN CERTIFICATE-----[^-]+-----END CERTIFICATE-----/g) ?? []; \
  for (const pem of pems) new X509Certificate(pem); \
  if (pems.length !== bundle.AWS_RDS_CA_BUNDLE_CERT_COUNT) throw new Error('RDS CA bundle: ' + pems.length + ' of ' + bundle.AWS_RDS_CA_BUNDLE_CERT_COUNT + ' certificates'); \
  writeFileSync('/app/rds-ca-bundle.pem', pems.join('\n') + '\n'); \
  " && rm /tmp/rds-ca-bundle.mts

RUN --mount=type=secret,id=cloud_ca,target=/etc/ssl/certs/ca-certificates.crt,mode=0444 \
    pnpm --filter doc-sync build

FROM node:24-slim AS runtime
ARG NODE_EXTRA_CA_CERTS
ARG SSL_CERT_FILE

RUN corepack enable

WORKDIR /app

COPY --from=pruner /repo/out/json/ ./
COPY --from=pruner /repo/pnpm-lock.yaml /repo/pnpm-workspace.yaml ./
COPY --from=pruner /repo/patches/ patches/
RUN --mount=type=secret,id=cloud_ca,target=/etc/ssl/certs/ca-certificates.crt,mode=0444 \
    corepack prepare --activate
COPY tsconfig.json ./

RUN --mount=type=secret,id=cloud_ca,target=/etc/ssl/certs/ca-certificates.crt,mode=0444 \
    pnpm install --frozen-lockfile --filter doc-sync... --prod --ignore-scripts

COPY --from=builder --exclude=**/node_modules --exclude=**/dist /app/ ./

ENV NODE_ENV=production
ENV DOC_SYNC_PORT=3050
ENV NODE_EXTRA_CA_CERTS=/app/rds-ca-bundle.pem

EXPOSE 3050

WORKDIR /app/apps/doc-sync
CMD ["node", "--import", "tsx", "src/index.ts"]
