# syntax=docker/dockerfile:1

FROM node:24-slim AS pruner

RUN corepack enable

WORKDIR /repo
COPY . .
RUN corepack prepare --activate && \
    turbo_version="$(node -p "require('./package.json').devDependencies.turbo.match(/[0-9.]+/)[0]")" && \
    pnpm dlx "turbo@${turbo_version}" prune relay --docker

FROM node:24-slim AS builder

RUN corepack enable

WORKDIR /app

COPY --from=pruner /repo/out/json/ ./
COPY --from=pruner /repo/pnpm-lock.yaml /repo/pnpm-workspace.yaml ./
COPY --from=pruner /repo/patches/ patches/
RUN corepack prepare --activate
COPY tsconfig.json ./

RUN pnpm install --frozen-lockfile --filter relay... --ignore-scripts
ENV PNPM_CONFIG_VERIFY_DEPS_BEFORE_RUN=false

COPY --from=pruner /repo/out/full/ ./

RUN pnpm --filter relay build

FROM node:24-slim AS runtime

RUN corepack enable

WORKDIR /app

COPY --from=pruner /repo/out/json/ ./
COPY --from=pruner /repo/pnpm-lock.yaml /repo/pnpm-workspace.yaml ./
COPY --from=pruner /repo/patches/ patches/
RUN corepack prepare --activate
COPY tsconfig.json ./

RUN pnpm install --frozen-lockfile --filter relay... --prod --ignore-scripts

COPY --from=builder --exclude=**/node_modules --exclude=**/dist /app/ ./

ENV NODE_ENV=production
ENV RELAY_PORT=3020
ENV PNPM_CONFIG_VERIFY_DEPS_BEFORE_RUN=false

EXPOSE 3020

CMD ["pnpm", "--filter", "relay", "exec", "tsx", "src/index.ts"]
