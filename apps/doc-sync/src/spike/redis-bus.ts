import { SkipFurtherHooksError } from "@hocuspocus/common";
import {
  type Configuration,
  Redis as RedisBus,
} from "@hocuspocus/extension-redis";
import type { Extension, onStoreDocumentPayload } from "@hocuspocus/server";
import { describeCause } from "@repo/http-service/describe-cause";
import type { StsReplayCache } from "@repo/http-service/internal-sts";
import { createRedisStsReplayCache } from "@repo/http-service/redis-sts-replay-cache";
import { log } from "@repo/observability/log";
import { createRedisClient } from "@repo/redis";
import { connectWithIamAuth, createRedisIamAuth } from "@repo/redis-iam";
import { ExecutionError, ResourceLockedError } from "@sesamecare-oss/redlock";
import type { DocSyncRedisBusConfig } from "./spike-env";

export type BusClient = ReturnType<typeof createRedisClient>;

export function redisBusExtension(createClient: () => BusClient): Extension {
  return new DocSyncRedisBus({ prefix: DOC_SYNC_BUS_PREFIX, createClient });
}

export function redisClientFactory(
  config: DocSyncRedisBusConfig
): () => BusClient {
  const iamAuth = config.iam && createRedisIamAuth(config.iam);
  return () => {
    const client = createRedisClient({
      url: config.url,
      onError: (error) => {
        log.warn("Doc sync Redis bus error", {
          event: REDIS_BUS_ERROR_EVENT,
          cause: describeCause(error),
        });
      },
      logger: {
        info: (message) =>
          log.info(message, { event: REDIS_BUS_LIFECYCLE_EVENT }),
        warn: (message) =>
          log.warn(message, { event: REDIS_BUS_LIFECYCLE_EVENT }),
      },
    });
    if (iamAuth) {
      connectWithIamAuth(client, iamAuth);
    } else {
      client.connect().catch(() => undefined);
    }
    return client;
  };
}

export function busStsReplayCache(createClient: () => BusClient): {
  cache: StsReplayCache;
  close: () => void;
} {
  const client = createClient();
  return {
    cache: createRedisStsReplayCache(client, DOC_SYNC_STS_REPLAY_KEY_PREFIX),
    close: () => client.disconnect(),
  };
}

class DocSyncRedisBus extends RedisBus {
  private readonly lockUnavailable = new Set<string>();

  constructor(configuration: Partial<Configuration>) {
    super(configuration);
    const acquire = this.redlock.acquire.bind(this.redlock);
    this.redlock.acquire = async (resources, duration, settings) => {
      try {
        return await acquire(resources, duration, settings);
      } catch (error) {
        if (!(await heldByAnotherTask(error))) {
          for (const resource of resources) {
            this.lockUnavailable.add(resource);
          }
        }
        throw error;
      }
    };
  }

  override async onStoreDocument(
    payload: onStoreDocumentPayload
  ): Promise<void> {
    try {
      await super.onStoreDocument(payload);
    } catch (error) {
      const unavailable = this.lockUnavailable.delete(
        busLockKey(payload.documentName)
      );
      if (!(unavailable && error instanceof SkipFurtherHooksError)) {
        throw error;
      }
      log.warn("Doc sync Redis bus lock unavailable; storing without it", {
        event: REDIS_BUS_LOCK_UNAVAILABLE_EVENT,
      });
    }
  }
}

async function heldByAnotherTask(error: unknown): Promise<boolean> {
  if (!(error instanceof ExecutionError)) {
    return false;
  }
  const attempts = await Promise.all(error.attempts);
  const refusals = attempts.flatMap((attempt) => [
    ...attempt.votesAgainst.values(),
  ]);
  return (
    refusals.length > 0 &&
    refusals.every((refusal) => refusal instanceof ResourceLockedError)
  );
}

export function busLockKey(documentName: string): string {
  return `${DOC_SYNC_BUS_PREFIX}:${documentName}:lock`;
}

export const DOC_SYNC_BUS_PREFIX = "doc-sync";
export const DOC_SYNC_STS_REPLAY_KEY_PREFIX = `${DOC_SYNC_BUS_PREFIX}:sts-replay:`;
export const REDIS_BUS_ERROR_EVENT = "doc_sync.redis_bus_error";
export const REDIS_BUS_LIFECYCLE_EVENT = "doc_sync.redis_bus_lifecycle";
export const REDIS_BUS_LOCK_UNAVAILABLE_EVENT =
  "doc_sync.redis_bus_lock_unavailable";
