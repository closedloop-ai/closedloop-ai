# syntax=docker/dockerfile:1

FROM node:24-slim AS pruner

RUN corepack enable

WORKDIR /repo
COPY . .
RUN corepack prepare --activate && \
    turbo_version="$(node -p "require('./package.json').devDependencies.turbo.match(/[0-9.]+/)[0]")" && \
    pnpm dlx "turbo@${turbo_version}" prune mcp --docker

FROM node:24-slim AS builder

RUN corepack enable

WORKDIR /app

COPY --from=pruner /repo/out/json/ ./
COPY --from=pruner /repo/pnpm-lock.yaml /repo/pnpm-workspace.yaml ./
COPY --from=pruner /repo/patches/ patches/
RUN corepack prepare --activate
COPY tsconfig.json ./

RUN pnpm install --frozen-lockfile --filter mcp... --ignore-scripts
ENV PNPM_CONFIG_VERIFY_DEPS_BEFORE_RUN=false

COPY --from=pruner /repo/out/full/ ./
RUN pnpm --filter @repo/database exec prisma generate --no-hints --schema=./prisma/schema.prisma

RUN pnpm --filter mcp build

FROM node:24-slim AS runtime

RUN corepack enable

WORKDIR /app

COPY --from=pruner /repo/out/json/ ./
COPY --from=pruner /repo/pnpm-lock.yaml /repo/pnpm-workspace.yaml ./
COPY --from=pruner /repo/patches/ patches/
RUN corepack prepare --activate
COPY tsconfig.json ./

RUN pnpm install --frozen-lockfile --filter mcp... --prod --ignore-scripts

COPY --from=builder --exclude=**/node_modules --exclude=**/dist /app/ ./

ENV NODE_ENV=production
ENV MCP_PORT=3010
ENV DD_LOGS_JSON=1
ENV PNPM_CONFIG_VERIFY_DEPS_BEFORE_RUN=false

EXPOSE 3010

COPY --from=builder /app/apps/mcp/docker-entrypoint.sh /usr/local/bin/docker-entrypoint.sh
RUN chmod +x /usr/local/bin/docker-entrypoint.sh
ENTRYPOINT ["/usr/local/bin/docker-entrypoint.sh"]

CMD ["pnpm", "--filter", "mcp", "exec", "tsx", "--require", "./src/preload.cjs", "src/index.ts"]
