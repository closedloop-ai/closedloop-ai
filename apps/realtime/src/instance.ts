import { createServer, type Server as HttpServer } from "node:http";
import { createInternalStsVerifier } from "@repo/http-service/internal-sts";
import { REALTIME_INTERNAL_STS_AUDIENCE } from "@repo/realtime-contract/internal";
import { createRevocations } from "@repo/realtime-contract/revocations";
import type { Redis } from "@repo/redis";
import { createRedisIamAuth } from "@repo/redis-iam";
import { createRealtimeBus } from "./bus/bus";
import type { RealtimeEnv } from "./env";
import { createRealtimeRequestListener } from "./http/app";
import { createInternalOidcVerifier } from "./http/internal";
import {
  createReadiness,
  Dependency,
  type Readiness,
} from "./lifecycle/readiness";
import {
  bindRedisDependency,
  connectRedis,
  type RealtimeRedisOptions,
} from "./redis/dependency";
import { createRealtimeStsReplayCache } from "./redis/sts-replay-cache";
import {
  composeRealtimeService,
  type RealtimeService,
  type RealtimeServiceDeps,
} from "./service";
import { startConfiguredSignalDelivery } from "./signal/delivery";

export type RealtimeInstanceDeps = Pick<
  RealtimeServiceDeps,
  "random" | "flushTelemetry" | "exit"
> & {
  instanceId: string;
  connectRedis?: (url: string, options?: RealtimeRedisOptions) => Redis;
};

export type RealtimeInstance = RealtimeService & {
  httpServer: HttpServer;
  readiness: Readiness;
  stopHeartbeat: () => void;
};

export function createRealtimeInstance(
  env: RealtimeEnv,
  deps: RealtimeInstanceDeps
): RealtimeInstance {
  const openRedis = deps.connectRedis ?? connectRedis;
  const readiness = createReadiness([
    Dependency.Redis,
    Dependency.Bus,
    Dependency.Listener,
  ]);
  const iamAuth = env.redisIam && createRedisIamAuth(env.redisIam);
  const redis = openRedis(env.redisUrl, { iamAuth });
  const counter = bindRedisDependency(redis, {
    instanceId: deps.instanceId,
    caps: env.connectionCaps,
    readiness,
  });
  const stopHeartbeat = counter.startHeartbeat();
  const revocations = createRevocations();
  const bus = createRealtimeBus({
    publisher: openRedis(env.redisUrl, {
      iamAuth,
      failWhileDisconnected: true,
    }),
    subscriber: openRedis(env.redisUrl, { iamAuth }),
    readiness,
    revocations,
  });
  const httpServer = createServer(
    createRealtimeRequestListener({
      readiness,
      internal: {
        verifyOidc: createInternalOidcVerifier(env.internalOidc),
        verifySts:
          env.internalSts === undefined
            ? undefined
            : createInternalStsVerifier(env.internalSts, {
                audience: REALTIME_INTERNAL_STS_AUDIENCE,
                replayCache: createRealtimeStsReplayCache(redis),
              }),
        bus,
      },
    })
  );
  const service = composeRealtimeService(httpServer, env, {
    random: deps.random,
    flushTelemetry: deps.flushTelemetry,
    exit: deps.exit,
    admitter: counter,
    revocations,
    startSignals: (io) =>
      startConfiguredSignalDelivery(io, readiness, env.listener),
    startBus: (io) => bus.start(io),
  });
  return { ...service, httpServer, readiness, stopHeartbeat };
}
